export interface DashboardUser {
  id: number;
  uid: string;
  email: string;
  name: string | null;
  role: 'merchant' | 'admin' | string;
}

export interface MerchantAccount {
  id: string;
  ownerUserId: number;
  businessName: string;
  legalName: string | null;
  businessCategory: string;
  contactEmail: string;
  status: 'pending' | 'active' | 'suspended';
  defaultCurrency: string;
  liveProcessingEnabled: boolean;
  enabledPaymentMethods: string[];
  createdAt: string;
}

export interface MerchantSite {
  id: string;
  merchantId: string;
  domain: string;
  environment: 'test' | 'live';
  isVerified: boolean;
  createdAt: string;
}

export interface ApiKeySummary {
  id: string;
  merchantId?: string;
  environment: 'test' | 'live';
  name: string;
  keyPrefix: string;
  keyHint: string;
  permissions?: string[];
  status: 'active' | 'revoked';
  lastUsedAt: string | null;
  revokedAt?: string | null;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  merchantId: string;
  environment: 'test' | 'live';
  merchantOrderRef: string;
  amountDecimal: string;
  refundedDecimal: string;
  currency: string;
  status: string;
  paymentMethod: string;
  providerCode: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  description: string | null;
  returnUrl: string;
  cancelUrl: string;
  originDomain: string;
  isSimulated: boolean;
  expiresAt: string;
  paidAt: string | null;
  createdAt: string;
  checkoutToken?: string | null;
}

export interface TransactionEvent {
  id: string;
  paymentId: string;
  merchantId: string;
  type: string;
  amountDecimal: string;
  currency: string;
  status: string;
  actorType: string;
  actorId: string;
  notes: string | null;
  createdAt: string;
}

export interface WebhookEndpointRecord {
  id: string;
  environment: 'test' | 'live';
  url: string;
  signingSecretHint: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  webhookEventId: string;
  endpointId: string;
  attemptNumber: number;
  httpStatus: number | null;
  responseBodySnippet: string | null;
  deliveryStatus: string;
  createdAt: string;
}

export interface RefundRecord {
  id: string;
  paymentId: string;
  merchantId: string;
  environment: string;
  amountDecimal: string;
  currency: string;
  reason: string;
  status: string;
  providerRefundRef: string | null;
  isSimulated: boolean;
  createdAt: string;
}

export interface ProviderRecord {
  id: string;
  code: string;
  name: string;
  category: string;
  isEnabled: boolean;
  sandboxSupported: boolean;
  liveSupported: boolean;
  acquiringInstitution: string | null;
  regulatoryStatus: string;
  contractVersion: string;
}

export interface ReconciliationItem {
  id: string;
  merchantId: string;
  providerCode: string;
  periodStart: string;
  periodEnd: string;
  internalTotalDecimal: string;
  providerTotalDecimal: string;
  discrepancyDecimal: string;
  matchedCount: number;
  unmatchedCount: number;
  status: string;
  notes: string | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  actorUserId: number | null;
  actorRole: string;
  merchantId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  environment: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface BanglaQRContractInfo {
  standard: string;
  adapterCode: string;
  version: string;
  liveActivationAllowed: boolean;
  sandboxPolicy: string;
  acquiringRequirements: Array<{
    key: string;
    label: string;
    requiredForLive: boolean;
    description: string;
  }>;
}

export interface DashboardBootstrapResponse {
  user: DashboardUser;
  merchant: MerchantAccount;
  initialTestKey: string | null;
  sites: MerchantSite[];
  apiKeys: ApiKeySummary[];
  payments: PaymentRecord[];
  transactions: TransactionEvent[];
  webhookEndpoints: WebhookEndpointRecord[];
  webhookDeliveries: WebhookDeliveryRecord[];
  refunds: RefundRecord[];
  providers: ProviderRecord[];
  banglaQrContract: BanglaQRContractInfo;
  reconciliations: ReconciliationItem[];
}
