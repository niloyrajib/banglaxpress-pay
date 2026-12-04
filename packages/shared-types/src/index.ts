export type PaymentEnvironment = 'test' | 'live';

export type MerchantStatus = 'pending' | 'active' | 'suspended';

export type PaymentStatus =
  | 'created'
  | 'pending'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'partially_refunded';

export type RefundStatus = 'pending' | 'succeeded' | 'failed';

export type ProviderCode = 'banglaqr';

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
  paymentMethod: string;
  providerCode: string;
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
