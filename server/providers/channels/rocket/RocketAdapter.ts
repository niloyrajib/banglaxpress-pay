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
import { RocketVerifier } from './RocketVerifier.ts';

export class RocketAdapter implements PaymentProviderAdapter {
  readonly code = 'rocket';
  readonly displayName = 'Rocket';
  readonly category = 'mfs' as const;
  readonly automaticVerificationAvailable = false;
  private verifier = new RocketVerifier();

  async initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult> {
    const externalRef = `rkt_${input.environment === 'test' ? 'sim' : 'man'}_${randomBytes(8).toString('hex')}`;
    const isSimulated = input.environment === 'test';
    return {
      providerCode: this.code,
      externalRef,
      status: 'pending',
      isSimulated,
      automaticVerificationAvailable: false,
      displayLabel: isSimulated
        ? 'Rocket Sandbox Simulation (Test Only)'
        : 'Rocket Authorized Business Account (Manual Verification)',
      instructions:
        input.receivingAccount?.instructions ||
        'Pay the exact BDT amount via Rocket Merchant Pay (*322# or Rocket App) and submit your Transaction ID.',
      rawRedactedResponse: {
        channel: 'rocket',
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
      evidence: { channel: 'rocket', receivedAt: new Date().toISOString() },
    };
  }

  async refundPayment(input: AdapterRefundInput): Promise<AdapterRefundResult> {
    return {
      providerRefundRef: `rkt_ref_${input.environment === 'test' ? 'sim' : 'man'}_${randomBytes(6).toString('hex')}`,
      status: input.environment === 'test' ? 'succeeded' : 'pending',
      isSimulated: input.environment === 'test',
      processedAt: new Date().toISOString(),
    };
  }
}
