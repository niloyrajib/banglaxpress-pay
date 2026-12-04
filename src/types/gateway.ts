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
  isEnabled?: boolean;
  verificationToken?: string | null;
  verificationMethod?: string | null;
  verifiedAt?: string | null;
  returnUrl?: string | null;
  cancelUrl?: string | null;
  apiKeyId?: string | null;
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
  receivingAccountId?: string | null;
  submittedTrxId?: string | null;
  verificationStatus?: string;
  verificationMethod?: string | null;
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
  merchantId?: string;
  environment: 'test' | 'live';
  url: string;
  signingSecretHint: string;
  events: string[];
  isActive: boolean;
  maxRetries?: number;
  rotatedAt?: string | null;
  createdAt: string;
}

export interface WebhookEventRecord {
  id: string;
  merchantId: string;
  paymentId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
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

export interface PaymentMethodConfigItem {
  id: string;
  code: string;
  displayName: string;
  category: string;
  isEnabled: boolean;
  sandboxSupported: boolean;
  liveApiSupported: boolean;
  automaticVerificationAvailable: boolean;
  defaultInstructions: string;
  sortOrder: number;
}

export interface ReceivingAccountItem {
  id: string;
  merchantId: string | null;
  environment: 'test' | 'live';
  paymentMethodCode: string;
  accountType: string;
  displayName: string;
  accountNumberOrIdentifier: string;
  accountNumberMasked: string;
  instructions: string;
  checkoutInstructions?: string | null;
  qrImageDataUrl?: string | null;
  isEnabled: boolean;
  eligibilityVerified: boolean;
  termsAccepted: boolean;
  minAmountDecimal: string;
  maxAmountDecimal: string;
  dailyLimitDecimal: string;
  dailyUsedDecimal: string;
  supportedCurrencies: string[];
  priority: number;
  createdAt?: string;
}

export interface RoutingRuleItem {
  id: string;
  paymentMethodCode: string;
  environment: 'test' | 'live';
  strategy: string;
  minAmountDecimal: string;
  maxAmountDecimal: string;
  isActive: boolean;
}

export interface PaymentSubmissionItem {
  id: string;
  paymentId: string;
  merchantId?: string;
  receivingAccountId: string | null;
  paymentMethodCode: string;
  trxId: string;
  senderPhone: string | null;
  submittedAmountDecimal: string;
  currency: string;
  transactionAt: string;
  receiptNote: string | null;
  receiptImageValidated: boolean;
  receiptDataUrl?: string | null;
  status: string;
  createdAt: string;
}

export interface VerificationAttemptItem {
  id: string;
  paymentId: string;
  submissionId: string | null;
  method: string;
  providerCode: string;
  status: string;
  failureReason: string | null;
  checkedAt: string;
}

export interface VerificationEvidenceItem {
  id: string;
  paymentId: string;
  verificationAttemptId?: string | null;
  verificationMethod: string;
  providerRef: string;
  trxId: string | null;
  receivingAccountId: string | null;
  verifiedAmountDecimal: string;
  currency: string;
  providerResponseStatus: string;
  officerUserId?: number | null;
  verifiedAt: string;
  metadata?: Record<string, unknown>;
}

export interface ManualVerificationActionItem {
  id: string;
  paymentId: string;
  submissionId: string | null;
  officerUserId: number;
  decision: string;
  notes: string;
  evidenceId: string | null;
  createdAt: string;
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

export interface ApiRequestLogItem {
  id: string;
  correlationId: string;
  merchantId: string | null;
  apiKeyId: string | null;
  environment: string;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  ipAddress: string | null;
  createdAt: string;
}

export interface BackgroundJobRunItem {
  id: string;
  jobName: string;
  status: string;
  itemsProcessed: number;
  summary: string;
  details: Record<string, unknown>;
  startedAt: string;
  completedAt: string | null;
}

export interface ChannelReadinessItem {
  code: string;
  displayName: string;
  category: string;
  liveModeStatus: 'NOT_CONFIGURED' | 'SANDBOX_ONLY' | 'MANUAL_WORKFLOW' | 'CONFIGURED';
  sandboxAvailable: boolean;
  liveAutomaticApiConfigured: boolean;
  inquiryContract: string;
  requiredEnvVars: string[];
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
  webhookEvents?: WebhookEventRecord[];
  webhookDeliveries: WebhookDeliveryRecord[];
  refunds: RefundRecord[];
  providers: ProviderRecord[];
  paymentMethodConfigs: PaymentMethodConfigItem[];
  receivingAccounts: ReceivingAccountItem[];
  paymentSubmissions: PaymentSubmissionItem[];
  verificationEvidence: VerificationEvidenceItem[];
  banglaQrContract: BanglaQRContractInfo;
  reconciliations: ReconciliationItem[];
}
