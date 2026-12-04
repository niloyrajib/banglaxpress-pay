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
import { ManualPaymentVerifier } from './ManualPaymentVerifier.ts';

export class ManualPaymentAdapter implements PaymentProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly category: 'bank' | 'custom';
  readonly automaticVerificationAvailable = false;
  private verifier = new ManualPaymentVerifier();

  constructor(code = 'bank_transfer', displayName = 'Manual Bank Transfer', category: 'bank' | 'custom' = 'bank') {
    this.code = code;
    this.displayName = displayName;
    this.category = category;
  }

  async initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult> {
    const externalRef = `man_${input.environment === 'test' ? 'sim' : 'live'}_${randomBytes(8).toString('hex')}`;
    const isSimulated = input.environment === 'test';
    return {
      providerCode: this.code,
      externalRef,
      status: 'pending',
      isSimulated,
      automaticVerificationAvailable: false,
      displayLabel: isSimulated
        ? `${this.displayName} Sandbox (Test Only)`
        : `${this.displayName} (Manual Verification)`,
      instructions:
        input.receivingAccount?.instructions ||
        'Complete the transfer to the assigned receiving account and submit your reference number.',
      rawRedactedResponse: {
        channel: this.code,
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

  async processCallback(_input: unknown): Promise<AdapterCallbackResult> {
    return {
      accepted: false,
      externalRef: '',
      status: 'failed',
      evidence: { error: 'Manual bank transfer channels do not accept automated callbacks.' },
    };
  }

  async refundPayment(input: AdapterRefundInput): Promise<AdapterRefundResult> {
    return {
      providerRefundRef: `man_ref_${randomBytes(6).toString('hex')}`,
      status: input.environment === 'test' ? 'succeeded' : 'pending',
      isSimulated: input.environment === 'test',
      processedAt: new Date().toISOString(),
    };
  }
}
