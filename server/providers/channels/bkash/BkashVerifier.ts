import { ChannelVerifier, AdapterVerificationResult } from '../../interfaces/PaymentProviderAdapter.ts';

export class BkashVerifier implements ChannelVerifier {
  async verifyTransaction(params: {
    paymentId: string;
    externalRef: string;
    trxId: string;
    expectedAmountDecimal: string;
    currency: string;
    expectedReceivingAccountIdentifier: string;
    environment: 'test' | 'live';
    providerCredentialsConfigured?: boolean;
    mockProviderResponse?: {
      status: 'succeeded' | 'failed';
      amountDecimal: string;
      currency: string;
      receivingAccountIdentifier: string;
      providerRef: string;
      transactionAt?: string;
    };
    evidence?: Record<string, unknown>;
  }): Promise<AdapterVerificationResult> {
    if (params.environment === 'live' && !params.providerCredentialsConfigured) {
      return {
        verified: false,
        automaticVerificationAvailable: false,
        providerStatus: 'under_review',
        externalRef: params.externalRef,
        isSimulated: false,
        verifiedAmountDecimal: '0.00',
        currency: params.currency,
        trxId: params.trxId,
        evidence: {
          mode: 'manual_verification_required',
          reason:
            'Official bKash Merchant API credentials are not configured. Routed to Administrator Manual Verification Queue.',
          checkedAt: new Date().toISOString(),
        },
      };
    }

    if (params.mockProviderResponse) {
      const m = params.mockProviderResponse;
      const amountMatches =
        Math.round(Number(m.amountDecimal) * 100) === Math.round(Number(params.expectedAmountDecimal) * 100);
      const currencyMatches = m.currency === params.currency;
      const accountMatches =
        m.receivingAccountIdentifier.trim() === params.expectedReceivingAccountIdentifier.trim();
      const passed = m.status === 'succeeded' && amountMatches && currencyMatches && accountMatches;

      return {
        verified: passed,
        automaticVerificationAvailable: true,
        providerStatus: passed ? 'succeeded' : 'failed',
        externalRef: m.providerRef || params.externalRef,
        isSimulated: params.environment === 'test',
        verifiedAmountDecimal: m.amountDecimal,
        currency: m.currency,
        receivingAccountIdentifier: m.receivingAccountIdentifier,
        trxId: params.trxId,
        evidence: {
          mode: params.environment === 'test' ? 'authorized_test_fixture' : 'official_api',
          amountMatches,
          currencyMatches,
          accountMatches,
          providerStatus: m.status,
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    if (params.environment === 'test') {
      const action = typeof params.evidence?.action === 'string' ? params.evidence.action : 'approve';
      return {
        verified: action === 'approve',
        automaticVerificationAvailable: false,
        providerStatus: action === 'approve' ? 'succeeded' : 'failed',
        externalRef: params.externalRef,
        isSimulated: true,
        verifiedAmountDecimal: params.expectedAmountDecimal,
        currency: params.currency,
        receivingAccountIdentifier: params.expectedReceivingAccountIdentifier,
        trxId: params.trxId,
        evidence: {
          mode: 'sandbox_simulation',
          channel: 'bkash',
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    return {
      verified: false,
      automaticVerificationAvailable: false,
      providerStatus: 'under_review',
      externalRef: params.externalRef,
      isSimulated: false,
      verifiedAmountDecimal: '0.00',
      currency: params.currency,
      trxId: params.trxId,
      evidence: {
        mode: 'manual_verification_required',
        reason: 'Live bKash official API inquiry requires configured merchant credentials.',
      },
    };
  }
}
