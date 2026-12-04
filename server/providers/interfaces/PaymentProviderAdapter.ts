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
  receivingAccount?: {
    id: string;
    displayName: string;
    accountNumberOrIdentifier: string;
    accountType: string;
    instructions: string;
  } | null;
}

export interface AdapterPaymentResult {
  providerCode: string;
  externalRef: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  isSimulated: boolean;
  automaticVerificationAvailable: boolean;
  displayLabel: string;
  qrPayload?: string;
  qrStandardLabel?: string;
  instructions?: string;
  rawRedactedResponse: Record<string, unknown>;
}

export interface AdapterVerificationResult {
  verified: boolean;
  automaticVerificationAvailable: boolean;
  providerStatus: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'expired' | 'under_review';
  externalRef: string;
  isSimulated: boolean;
  verifiedAmountDecimal: string;
  currency: string;
  receivingAccountIdentifier?: string;
  trxId?: string;
  evidence: Record<string, unknown>;
}

export interface AdapterStatusResult {
  externalRef: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'expired' | 'under_review';
  isSimulated: boolean;
  checkedAt: string;
}

export interface AdapterCallbackResult {
  accepted: boolean;
  externalRef: string;
  trxId?: string;
  amountDecimal?: string;
  currency?: string;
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

export interface ChannelVerifier {
  verifyTransaction(params: {
    paymentId: string;
    externalRef: string;
    trxId: string;
    expectedAmountDecimal: string;
    currency: string;
    expectedReceivingAccountIdentifier: string;
    environment: AdapterEnvironment;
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
  }): Promise<AdapterVerificationResult>;
}

export interface PaymentProviderAdapter {
  readonly code: string;
  readonly displayName: string;
  readonly category: 'qr' | 'mfs' | 'card' | 'bank' | 'custom';
  readonly automaticVerificationAvailable: boolean;

  initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult>;
  verifyPayment(
    externalRef: string,
    context: {
      environment: AdapterEnvironment;
      expectedAmountDecimal: string;
      currency: string;
      trxId?: string;
      expectedReceivingAccountIdentifier?: string;
      providerCredentialsConfigured?: boolean;
      evidence?: Record<string, unknown>;
    }
  ): Promise<AdapterVerificationResult>;
  getPaymentStatus(
    externalRef: string,
    context: { environment: AdapterEnvironment }
  ): Promise<AdapterStatusResult>;
  processCallback(input: unknown): Promise<AdapterCallbackResult>;
  refundPayment?(input: AdapterRefundInput): Promise<AdapterRefundResult>;
}
