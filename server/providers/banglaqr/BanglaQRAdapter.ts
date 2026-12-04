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
} from '../interfaces/PaymentProviderAdapter.ts';
import { buildBanglaQRSandboxPayload } from './BanglaQRContract.ts';

export class LiveAcquirerNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveAcquirerNotConfiguredError';
  }
}

export class BanglaQRAdapter implements PaymentProviderAdapter {
  readonly code = 'banglaqr';
  readonly displayName = 'BanglaQR (Bangladesh Bank Standard)';
  readonly category = 'qr' as const;
  readonly automaticVerificationAvailable = false;

  async initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult> {
    if (input.environment === 'live') {
      throw new LiveAcquirerNotConfiguredError(
        'Live BanglaQR processing requires an onboarded Bangladesh Bank authorized acquiring institution and approved live credentials.'
      );
    }

    const externalRef = `bqr_sim_${randomBytes(10).toString('hex')}`;
    const qrPayload = buildBanglaQRSandboxPayload({
      paymentId: input.paymentId,
      merchantId: input.merchantId,
      merchantName: input.merchantName,
      merchantOrderRef: input.merchantOrderRef,
      amountDecimal: input.amountDecimal,
    });

    return {
      providerCode: this.code,
      externalRef,
      status: 'pending',
      isSimulated: true,
      automaticVerificationAvailable: this.automaticVerificationAvailable,
      displayLabel: 'BanglaQR Sandbox Simulation (Test Only)',
      qrPayload,
      qrStandardLabel: 'SANDBOX SIMULATION — NOT AN OFFICIAL LIVE BANGLAQR',
      rawRedactedResponse: {
        mode: 'sandbox_simulation',
        externalRef,
        currency: input.currency,
        amountDecimal: input.amountDecimal,
        generatedAt: new Date().toISOString(),
      },
    };
  }

  async verifyPayment(
    externalRef: string,
    context: {
      environment: 'test' | 'live';
      expectedAmountDecimal: string;
      currency: string;
      evidence?: Record<string, unknown>;
    }
  ): Promise<AdapterVerificationResult> {
    if (context.environment === 'live') {
      throw new LiveAcquirerNotConfiguredError(
        'Live BanglaQR verification cannot execute without an authorized acquiring institution transaction inquiry endpoint.'
      );
    }

    const action = typeof context.evidence?.action === 'string' ? context.evidence.action : 'approve';
    if (action === 'fail') {
      return {
        verified: false,
        automaticVerificationAvailable: this.automaticVerificationAvailable,
        providerStatus: 'failed',
        externalRef,
        isSimulated: true,
        verifiedAmountDecimal: context.expectedAmountDecimal,
        currency: context.currency,
        evidence: {
          mode: 'sandbox_simulation',
          verificationSource: 'banglaqr_sandbox_simulator',
          reason: 'Simulated acquirer decline',
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    return {
      verified: true,
      automaticVerificationAvailable: this.automaticVerificationAvailable,
      providerStatus: 'succeeded',
      externalRef,
      isSimulated: true,
      verifiedAmountDecimal: context.expectedAmountDecimal,
      currency: context.currency,
      evidence: {
        mode: 'sandbox_simulation',
        verificationSource: 'banglaqr_sandbox_inquiry',
        acquirerSimRef: `acq_${randomBytes(6).toString('hex')}`,
        verifiedAt: new Date().toISOString(),
      },
    };
  }

  async getPaymentStatus(
    externalRef: string,
    context: { environment: 'test' | 'live' }
  ): Promise<AdapterStatusResult> {
    if (context.environment === 'live') {
      throw new LiveAcquirerNotConfiguredError(
        'Live BanglaQR status inquiry requires authorized acquiring institution credentials.'
      );
    }

    return {
      externalRef,
      status: 'pending',
      isSimulated: true,
      checkedAt: new Date().toISOString(),
    };
  }

  async processCallback(input: unknown): Promise<AdapterCallbackResult> {
    if (!input || typeof input !== 'object') {
      return {
        accepted: false,
        externalRef: '',
        status: 'failed',
        evidence: { error: 'Invalid callback payload' },
      };
    }

    const data = input as Record<string, unknown>;
    const externalRef = typeof data.externalRef === 'string' ? data.externalRef : '';
    const status = data.status === 'succeeded' || data.status === 'cancelled' ? data.status : 'failed';

    return {
      accepted: Boolean(externalRef),
      externalRef,
      status,
      evidence: {
        receivedAt: new Date().toISOString(),
        mode: 'sandbox_simulation',
      },
    };
  }

  async refundPayment(input: AdapterRefundInput): Promise<AdapterRefundResult> {
    if (input.environment === 'live') {
      throw new LiveAcquirerNotConfiguredError(
        'Live BanglaQR refunds require authorized acquiring institution refund API configuration.'
      );
    }

    return {
      providerRefundRef: `bqr_ref_sim_${randomBytes(8).toString('hex')}`,
      status: 'succeeded',
      isSimulated: true,
      processedAt: new Date().toISOString(),
    };
  }
}
