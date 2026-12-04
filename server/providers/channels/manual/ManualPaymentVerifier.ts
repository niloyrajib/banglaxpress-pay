import { ChannelVerifier, AdapterVerificationResult } from '../../interfaces/PaymentProviderAdapter.ts';

export class ManualPaymentVerifier implements ChannelVerifier {
  async verifyTransaction(params: {
    paymentId: string;
    externalRef: string;
    trxId: string;
    expectedAmountDecimal: string;
    currency: string;
    expectedReceivingAccountIdentifier: string;
    environment: 'test' | 'live';
    evidence?: Record<string, unknown>;
  }): Promise<AdapterVerificationResult> {
    if (params.environment === 'test' && params.evidence?.action) {
      const approved = params.evidence.action === 'approve';
      return {
        verified: approved,
        automaticVerificationAvailable: false,
        providerStatus: approved ? 'succeeded' : 'failed',
        externalRef: params.externalRef,
        isSimulated: true,
        verifiedAmountDecimal: params.expectedAmountDecimal,
        currency: params.currency,
        receivingAccountIdentifier: params.expectedReceivingAccountIdentifier,
        trxId: params.trxId,
        evidence: {
          mode: 'sandbox_simulation',
          channel: 'manual',
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    return {
      verified: false,
      automaticVerificationAvailable: false,
      providerStatus: 'under_review',
      externalRef: params.externalRef,
      isSimulated: params.environment === 'test',
      verifiedAmountDecimal: '0.00',
      currency: params.currency,
      trxId: params.trxId,
      evidence: {
        mode: 'manual_admin_verification_required',
        checkedAt: new Date().toISOString(),
      },
    };
  }
}
