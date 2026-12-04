export type PaymentEnvironment = 'test' | 'live';

export type MerchantStatus = 'pending' | 'active' | 'suspended';

export type PaymentStatus =
  | 'created'
  | 'pending'
  | 'submitted'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'under_review'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'partially_refunded';

export type VerificationStatus =
  | 'unverified'
  | 'submitted'
  | 'verifying'
  | 'verified'
  | 'rejected'
  | 'under_review';

export type VerificationMethod =
  | 'official_api'
  | 'provider_callback'
  | 'manual_admin'
  | 'sandbox_simulation';

export type RefundStatus = 'pending' | 'succeeded' | 'failed';

export type ProviderCode = 'bkash' | 'nagad' | 'rocket' | 'banglaqr' | 'bank_transfer' | string;

export type ReceivingAccountType =
  | 'authorized_merchant_account'
  | 'authorized_business_account'
  | 'bank_account'
  | 'acquirer_connected_qr'
  | 'other_permitted';

export interface CustomerDetails {
  name: string;
  email: string;
  phone?: string;
}

export interface CreatePaymentInput {
  amount: number | string;
  currency: 'BDT';
  merchantOrderRef: string;
  customer: CustomerDetails;
  paymentMethod?: ProviderCode;
  description?: string;
  returnUrl: string;
  cancelUrl: string;
  originDomain: string;
}

export interface PaymentResponse {
  id: string;
  merchantId: string;
  environment: PaymentEnvironment;
  merchantOrderRef: string;
  amount: string;
  refundedAmount: string;
  currency: string;
  status: PaymentStatus;
  verificationStatus: VerificationStatus;
  verificationMethod: VerificationMethod | null;
  paymentMethod: string;
  providerCode: string;
  receivingAccountId: string | null;
  submittedTrxId: string | null;
  customer: CustomerDetails;
  description: string | null;
  checkoutUrl: string;
  checkoutSessionToken: string;
  returnUrl: string;
  cancelUrl: string;
  isSimulated: boolean;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
}

export interface BanglaQRAcquiringRequirement {
  key: string;
  label: string;
  requiredForLive: boolean;
  description: string;
}
