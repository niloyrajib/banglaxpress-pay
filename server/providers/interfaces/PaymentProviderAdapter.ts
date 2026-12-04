export type AdapterEnvironment = 'test' | 'live';

export interface AdapterInitPaymentInput {
  paymentId: string;
  merchantId: string;
  merchantName: string;
  merchantOrderRef: string;
  amountDecimal: string;
  currency: 'BDT';
  environment: AdapterEnvironment;
  description?: string | null;
  expiresAt: Date;
}

export interface AdapterPaymentResult {
  providerCode: string;
  externalRef: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  isSimulated: boolean;
  displayLabel: string;
  qrPayload?: string;
  qrStandardLabel?: string;
  rawRedactedResponse: Record<string, unknown>;
}

export interface AdapterVerificationResult {
  verified: boolean;
  providerStatus: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  externalRef: string;
  isSimulated: boolean;
  verifiedAmountDecimal: string;
  currency: string;
  evidence: Record<string, unknown>;
}

export interface AdapterStatusResult {
  externalRef: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'expired';
  isSimulated: boolean;
  checkedAt: string;
}

export interface AdapterCallbackResult {
  accepted: boolean;
  externalRef: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  evidence: Record<string, unknown>;
}

export interface AdapterRefundInput {
  paymentId: string;
  externalRef: string;
  refundId: string;
  amountDecimal: string;
  currency: string;
  reason: string;
  environment: AdapterEnvironment;
}

export interface AdapterRefundResult {
  providerRefundRef: string;
  status: 'succeeded' | 'pending' | 'failed';
  isSimulated: boolean;
  processedAt: string;
}

export interface PaymentProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly category: 'qr' | 'mfs' | 'card' | 'bank';

  initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult>;
  verifyPayment(
    externalRef: string,
    context: { environment: AdapterEnvironment; expectedAmountDecimal: string; currency: string; evidence?: Record<string, unknown> }
  ): Promise<AdapterVerificationResult>;
  getPaymentStatus(
    externalRef: string,
    context: { environment: AdapterEnvironment }
  ): Promise<AdapterStatusResult>;
  processCallback(input: unknown): Promise<AdapterCallbackResult>;
  refundPayment?(input: AdapterRefundInput): Promise<AdapterRefundResult>;
}
