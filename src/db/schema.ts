import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. User
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name'),
  role: text('role').notNull().default('merchant'), // 'merchant' | 'admin'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Merchant
export const merchants = pgTable(
  'merchants',
  {
    id: text('id').primaryKey(), // mch_...
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    businessName: text('business_name').notNull(),
    legalName: text('legal_name'),
    businessCategory: text('business_category').notNull().default('E-Commerce'),
    contactEmail: text('contact_email').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'active' | 'suspended'
    defaultCurrency: text('default_currency').notNull().default('BDT'),
    liveProcessingEnabled: boolean('live_processing_enabled').notNull().default(false),
    enabledPaymentMethods: jsonb('enabled_payment_methods')
      .$type<string[]>()
      .notNull()
      .default(['banglaqr']),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('merchants_owner_idx').on(table.ownerUserId),
    index('merchants_status_idx').on(table.status),
  ]
);

// 3. MerchantSite
export const merchantSites = pgTable(
  'merchant_sites',
  {
    id: text('id').primaryKey(), // site_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    domain: text('domain').notNull(),
    environment: text('environment').notNull().default('test'), // 'test' | 'live'
    isVerified: boolean('is_verified').notNull().default(true),
    isEnabled: boolean('is_enabled').notNull().default(true),
    verificationToken: text('verification_token'),
    verificationMethod: text('verification_method').notNull().default('dns_txt'),
    verifiedAt: timestamp('verified_at'),
    returnUrl: text('return_url'),
    cancelUrl: text('cancel_url'),
    apiKeyId: text('api_key_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('merchant_sites_unique_idx').on(table.merchantId, table.domain, table.environment),
    index('merchant_sites_merchant_idx').on(table.merchantId),
  ]
);

// 4. ApiKey
export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(), // key_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull(), // 'test' | 'live'
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(), // 'bxpay_test_' | 'bxpay_live_'
    keyHint: text('key_hint').notNull(), // last 4 chars
    secretHash: text('secret_hash').notNull().unique(),
    permissions: jsonb('permissions')
      .$type<string[]>()
      .notNull()
      .default(['payments:write', 'payments:read', 'refunds:write', 'transactions:read']),
    status: text('status').notNull().default('active'), // 'active' | 'revoked'
    lastUsedAt: timestamp('last_used_at'),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('api_keys_merchant_idx').on(table.merchantId),
    index('api_keys_status_idx').on(table.status),
  ]
);

// 5. PaymentProvider
export const paymentProviders = pgTable('payment_providers', {
  id: text('id').primaryKey(), // prov_...
  code: text('code').notNull().unique(), // 'banglaqr'
  name: text('name').notNull(), // 'BanglaQR (Bangladesh Bank Standard)'
  category: text('category').notNull().default('qr'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  sandboxSupported: boolean('sandbox_supported').notNull().default(true),
  liveSupported: boolean('live_supported').notNull().default(false),
  acquiringInstitution: text('acquiring_institution'),
  regulatoryStatus: text('regulatory_status')
    .notNull()
    .default('awaiting_acquiring_institution_onboarding'),
  contractVersion: text('contract_version').notNull().default('1.0.0'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. ProviderConfiguration
export const providerConfigurations = pgTable(
  'provider_configurations',
  {
    id: text('id').primaryKey(), // pcfg_...
    providerId: text('provider_id')
      .references(() => paymentProviders.id, { onDelete: 'cascade' })
      .notNull(),
    merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'cascade' }),
    environment: text('environment').notNull().default('test'), // 'test' | 'live'
    encryptedCredentials: text('encrypted_credentials').notNull(),
    credentialsIv: text('credentials_iv').notNull(),
    credentialsTag: text('credentials_tag').notNull(),
    configMetadata: jsonb('config_metadata').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('sandbox_only'), // 'sandbox_only' | 'pending_acquirer' | 'active' | 'disabled'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('provider_configs_provider_idx').on(table.providerId)]
);

// 7. Payment
export const payments = pgTable(
  'payments',
  {
    id: text('id').primaryKey(), // pay_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull().default('test'), // 'test' | 'live'
    merchantOrderRef: text('merchant_order_ref').notNull(),
    amountDecimal: numeric('amount_decimal', { precision: 14, scale: 2 }).notNull(),
    refundedDecimal: numeric('refunded_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    currency: text('currency').notNull().default('BDT'),
    status: text('status').notNull().default('created'), // 'created' | 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partially_refunded'
    paymentMethod: text('payment_method').notNull().default('banglaqr'),
    providerCode: text('provider_code').notNull().default('banglaqr'),
    receivingAccountId: text('receiving_account_id'),
    submittedTrxId: text('submitted_trx_id'),
    verificationStatus: text('verification_status').notNull().default('unverified'), // 'unverified' | 'submitted' | 'verifying' | 'verified' | 'rejected' | 'under_review'
    verificationMethod: text('verification_method'), // 'official_api' | 'provider_callback' | 'manual_admin' | 'sandbox_simulation'
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email').notNull(),
    customerPhone: text('customer_phone'),
    description: text('description'),
    returnUrl: text('return_url').notNull(),
    cancelUrl: text('cancel_url').notNull(),
    originDomain: text('origin_domain').notNull(),
    isSimulated: boolean('is_simulated').notNull().default(true),
    expiresAt: timestamp('expires_at').notNull(),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('payments_merchant_order_env_idx').on(
      table.merchantId,
      table.environment,
      table.merchantOrderRef
    ),
    index('payments_merchant_status_idx').on(table.merchantId, table.status),
    index('payments_created_idx').on(table.createdAt),
    index('payments_receiving_account_idx').on(table.receivingAccountId),
  ]
);

// 8. PaymentTransaction (Immutable financial event history)
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: text('id').primaryKey(), // ptx_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // 'created' | 'session_opened' | 'provider_init' | 'verification' | 'capture' | 'cancel' | 'refund' | 'expiry'
    amountDecimal: numeric('amount_decimal', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    status: text('status').notNull(),
    actorType: text('actor_type').notNull(), // 'merchant_api' | 'checkout_customer' | 'provider_adapter' | 'admin' | 'system'
    actorId: text('actor_id').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_tx_payment_idx').on(table.paymentId),
    index('payment_tx_merchant_idx').on(table.merchantId),
  ]
);

// 9. ProviderTransaction
export const providerTransactions = pgTable(
  'provider_transactions',
  {
    id: text('id').primaryKey(), // prtx_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    providerCode: text('provider_code').notNull(),
    externalRef: text('external_ref').notNull(),
    environment: text('environment').notNull(),
    requestPayloadRedacted: jsonb('request_payload_redacted')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    responsePayloadRedacted: jsonb('response_payload_redacted')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    providerStatus: text('provider_status').notNull(),
    isSimulated: boolean('is_simulated').notNull().default(true),
    verifiedEvidence: jsonb('verified_evidence')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('provider_tx_payment_idx').on(table.paymentId),
    index('provider_tx_ext_ref_idx').on(table.externalRef),
  ]
);

// 10. CheckoutSession
export const checkoutSessions = pgTable(
  'checkout_sessions',
  {
    id: text('id').primaryKey(), // cs_...
    token: text('token').notNull().unique(),
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('open'), // 'open' | 'completed' | 'expired' | 'cancelled'
    selectedMethod: text('selected_method').notNull().default('banglaqr'),
    expiresAt: timestamp('expires_at').notNull(),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('checkout_sessions_payment_idx').on(table.paymentId),
    index('checkout_sessions_token_idx').on(table.token),
  ]
);

// 11. WebhookEndpoint
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: text('id').primaryKey(), // whep_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull().default('test'),
    url: text('url').notNull(),
    signingSecretEncrypted: text('signing_secret_encrypted').notNull(),
    signingSecretIv: text('signing_secret_iv').notNull(),
    signingSecretTag: text('signing_secret_tag').notNull(),
    signingSecretHint: text('signing_secret_hint').notNull(),
    events: jsonb('events')
      .$type<string[]>()
      .notNull()
      .default(['payment.succeeded', 'payment.failed', 'payment.cancelled', 'refund.succeeded']),
    isActive: boolean('is_active').notNull().default(true),
    maxRetries: integer('max_retries').notNull().default(5),
    rotatedAt: timestamp('rotated_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('webhook_endpoints_merchant_idx').on(table.merchantId)]
);

// 12. WebhookEvent
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: text('id').primaryKey(), // whevt_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    paymentId: text('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('webhook_events_merchant_idx').on(table.merchantId)]
);

// 13. WebhookDelivery
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(), // whdel_...
    webhookEventId: text('webhook_event_id')
      .references(() => webhookEvents.id, { onDelete: 'cascade' })
      .notNull(),
    endpointId: text('endpoint_id')
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' })
      .notNull(),
    attemptNumber: integer('attempt_number').notNull().default(1),
    httpStatus: integer('http_status'),
    responseBodySnippet: text('response_body_snippet'),
    deliveryStatus: text('delivery_status').notNull().default('pending'), // 'pending' | 'delivered' | 'failed'
    nextRetryAt: timestamp('next_retry_at'),
    deliveredAt: timestamp('delivered_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('webhook_deliveries_event_idx').on(table.webhookEventId),
    index('webhook_deliveries_endpoint_idx').on(table.endpointId),
  ]
);

// 14. Refund
export const refunds = pgTable(
  'refunds',
  {
    id: text('id').primaryKey(), // ref_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    environment: text('environment').notNull().default('test'),
    amountDecimal: numeric('amount_decimal', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'succeeded' | 'failed'
    providerRefundRef: text('provider_refund_ref'),
    isSimulated: boolean('is_simulated').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    processedAt: timestamp('processed_at'),
  },
  (table) => [
    index('refunds_payment_idx').on(table.paymentId),
    index('refunds_merchant_idx').on(table.merchantId),
  ]
);

// 15. IdempotencyRecord
export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    id: text('id').primaryKey(), // idem_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestMethod: text('request_method').notNull(),
    requestPath: text('request_path').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').$type<Record<string, unknown>>().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_unique_idx').on(
      table.merchantId,
      table.idempotencyKey,
      table.requestMethod,
      table.requestPath
    ),
  ]
);

// 16. AuditLog
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(), // aud_...
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorRole: text('actor_role').notNull(), // 'merchant' | 'admin' | 'api_key' | 'system'
    merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    environment: text('environment').notNull().default('test'),
    ipAddress: text('ip_address'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_merchant_idx').on(table.merchantId),
    index('audit_logs_created_idx').on(table.createdAt),
  ]
);

// 17. ReconciliationRecord
export const reconciliationRecords = pgTable(
  'reconciliation_records',
  {
    id: text('id').primaryKey(), // rec_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    providerCode: text('provider_code').notNull(),
    periodStart: timestamp('period_start').notNull(),
    periodEnd: timestamp('period_end').notNull(),
    internalTotalDecimal: numeric('internal_total_decimal', { precision: 14, scale: 2 }).notNull(),
    providerTotalDecimal: numeric('provider_total_decimal', { precision: 14, scale: 2 }).notNull(),
    discrepancyDecimal: numeric('discrepancy_decimal', { precision: 14, scale: 2 }).notNull(),
    matchedCount: integer('matched_count').notNull().default(0),
    unmatchedCount: integer('unmatched_count').notNull().default(0),
    status: text('status').notNull().default('matched'), // 'matched' | 'discrepancy' | 'pending'
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('reconciliation_merchant_idx').on(table.merchantId)]
);

// 18. SettlementRecord
export const settlementRecords = pgTable(
  'settlement_records',
  {
    id: text('id').primaryKey(), // stl_...
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    providerCode: text('provider_code').notNull(),
    settlementRef: text('settlement_ref').notNull().unique(),
    grossAmountDecimal: numeric('gross_amount_decimal', { precision: 14, scale: 2 }).notNull(),
    feeAmountDecimal: numeric('fee_amount_decimal', { precision: 14, scale: 2 }).notNull(),
    netAmountDecimal: numeric('net_amount_decimal', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    status: text('status').notNull().default('pending'), // 'pending' | 'scheduled' | 'settled'
    settledAt: timestamp('settled_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('settlement_merchant_idx').on(table.merchantId)]
);

// 19. PaymentMethodConfig
export const paymentMethodConfigs = pgTable(
  'payment_method_configs',
  {
    id: text('id').primaryKey(), // pmc_...
    code: text('code').notNull().unique(), // 'bkash' | 'nagad' | 'rocket' | 'banglaqr' | 'bank_transfer' | custom
    displayName: text('display_name').notNull(),
    category: text('category').notNull().default('mfs'), // 'mfs' | 'qr' | 'bank' | 'custom'
    isEnabled: boolean('is_enabled').notNull().default(true),
    sandboxSupported: boolean('sandbox_supported').notNull().default(true),
    liveApiSupported: boolean('live_api_supported').notNull().default(false),
    automaticVerificationAvailable: boolean('automatic_verification_available').notNull().default(false),
    defaultInstructions: text('default_instructions').notNull(),
    sortOrder: integer('sort_order').notNull().default(10),
    configMetadata: jsonb('config_metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('payment_method_configs_enabled_idx').on(table.isEnabled)]
);

// 20. ReceivingAccount
export const receivingAccounts = pgTable(
  'receiving_accounts',
  {
    id: text('id').primaryKey(), // rcv_...
    merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'cascade' }),
    environment: text('environment').notNull().default('test'), // 'test' | 'live'
    paymentMethodCode: text('payment_method_code').notNull(),
    accountType: text('account_type').notNull(), // 'authorized_merchant_account' | 'authorized_business_account' | 'bank_account' | 'acquirer_connected_qr' | 'other_permitted'
    displayName: text('display_name').notNull(),
    accountNumberOrIdentifier: text('account_number_or_identifier').notNull(),
    accountNumberMasked: text('account_number_masked').notNull(),
    encryptedSensitiveMeta: text('encrypted_sensitive_meta').notNull(),
    sensitiveIv: text('sensitive_iv').notNull(),
    sensitiveTag: text('sensitive_tag').notNull(),
    instructions: text('instructions').notNull(),
    checkoutInstructions: text('checkout_instructions'),
    qrImageDataUrl: text('qr_image_data_url'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    eligibilityVerified: boolean('eligibility_verified').notNull().default(false),
    termsAccepted: boolean('terms_accepted').notNull().default(false),
    minAmountDecimal: numeric('min_amount_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('10.00'),
    maxAmountDecimal: numeric('max_amount_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('500000.00'),
    dailyLimitDecimal: numeric('daily_limit_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('1000000.00'),
    dailyUsedDecimal: numeric('daily_used_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    dailyResetDate: text('daily_reset_date').notNull().default('1970-01-01'),
    supportedCurrencies: jsonb('supported_currencies').$type<string[]>().notNull().default(['BDT']),
    priority: integer('priority').notNull().default(100),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('receiving_accounts_method_env_idx').on(
      table.paymentMethodCode,
      table.environment,
      table.isEnabled
    ),
    index('receiving_accounts_merchant_idx').on(table.merchantId),
  ]
);

// 21. AccountRoutingRule
export const accountRoutingRules = pgTable(
  'account_routing_rules',
  {
    id: text('id').primaryKey(), // rrule_...
    paymentMethodCode: text('payment_method_code').notNull(),
    environment: text('environment').notNull().default('test'),
    strategy: text('strategy').notNull().default('priority_lowest_utilization'), // 'priority_lowest_utilization' | 'priority_round_robin' | 'exact_priority'
    minAmountDecimal: numeric('min_amount_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('1.00'),
    maxAmountDecimal: numeric('max_amount_decimal', { precision: 14, scale: 2 })
      .notNull()
      .default('10000000.00'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('routing_rules_method_env_idx').on(table.paymentMethodCode, table.environment)]
);

// 22. PaymentSubmission
export const paymentSubmissions = pgTable(
  'payment_submissions',
  {
    id: text('id').primaryKey(), // sub_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    merchantId: text('merchant_id')
      .references(() => merchants.id, { onDelete: 'cascade' })
      .notNull(),
    receivingAccountId: text('receiving_account_id')
      .references(() => receivingAccounts.id, { onDelete: 'set null' }),
    paymentMethodCode: text('payment_method_code').notNull(),
    trxId: text('trx_id').notNull(),
    senderPhone: text('sender_phone'),
    submittedAmountDecimal: numeric('submitted_amount_decimal', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    transactionAt: timestamp('transaction_at').notNull(),
    receiptNote: text('receipt_note'),
    receiptImageValidated: boolean('receipt_image_validated').notNull().default(false),
    receiptDataUrl: text('receipt_data_url'),
    status: text('status').notNull().default('submitted'), // 'submitted' | 'verifying' | 'approved' | 'rejected' | 'under_review'
    submittedByIp: text('submitted_by_ip'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_submissions_payment_idx').on(table.paymentId),
    index('payment_submissions_merchant_idx').on(table.merchantId),
    index('payment_submissions_status_idx').on(table.status),
  ]
);

// 23. TransactionReferenceRegistry (Global uniqueness across payments per method/env)
export const transactionReferenceRegistry = pgTable(
  'transaction_reference_registry',
  {
    id: text('id').primaryKey(), // tref_...
    paymentMethodCode: text('payment_method_code').notNull(),
    environment: text('environment').notNull(), // 'test' | 'live'
    normalizedTrxId: text('normalized_trx_id').notNull(),
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    receivingAccountId: text('receiving_account_id'),
    status: text('status').notNull().default('claimed'), // 'claimed' | 'verified' | 'released'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('trx_ref_unique_method_env_idx').on(
      table.paymentMethodCode,
      table.environment,
      table.normalizedTrxId
    ),
    index('trx_ref_payment_idx').on(table.paymentId),
  ]
);

// 24. VerificationAttempt
export const verificationAttempts = pgTable(
  'verification_attempts',
  {
    id: text('id').primaryKey(), // vatt_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    submissionId: text('submission_id').references(() => paymentSubmissions.id, {
      onDelete: 'set null',
    }),
    method: text('method').notNull(), // 'official_api' | 'provider_callback' | 'manual_admin' | 'sandbox_simulation'
    providerCode: text('provider_code').notNull(),
    status: text('status').notNull(), // 'started' | 'passed' | 'failed' | 'inconclusive'
    failureReason: text('failure_reason'),
    checkedAt: timestamp('checked_at').defaultNow().notNull(),
  },
  (table) => [index('verification_attempts_payment_idx').on(table.paymentId)]
);

// 25. VerificationEvidence
export const verificationEvidence = pgTable(
  'verification_evidence',
  {
    id: text('id').primaryKey(), // vev_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    verificationAttemptId: text('verification_attempt_id').references(
      () => verificationAttempts.id,
      { onDelete: 'set null' }
    ),
    verificationMethod: text('verification_method').notNull(), // 'official_api' | 'provider_callback' | 'manual_admin' | 'sandbox_simulation'
    providerRef: text('provider_ref').notNull(),
    trxId: text('trx_id'),
    receivingAccountId: text('receiving_account_id'),
    verifiedAmountDecimal: numeric('verified_amount_decimal', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    providerResponseStatus: text('provider_response_status').notNull(),
    verifiedAt: timestamp('verified_at').defaultNow().notNull(),
    officerUserId: integer('officer_user_id').references(() => users.id, { onDelete: 'set null' }),
    auditLogId: text('audit_log_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('verification_evidence_payment_idx').on(table.paymentId)]
);

// 26. ProviderCallback
export const providerCallbacks = pgTable(
  'provider_callbacks',
  {
    id: text('id').primaryKey(), // pcb_...
    providerCode: text('provider_code').notNull(),
    externalRef: text('external_ref').notNull(),
    trxId: text('trx_id'),
    signatureValid: boolean('signature_valid').notNull().default(false),
    sourceAuthenticated: boolean('source_authenticated').notNull().default(false),
    payloadRedacted: jsonb('payload_redacted').$type<Record<string, unknown>>().notNull().default({}),
    processed: boolean('processed').notNull().default(false),
    paymentId: text('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('provider_callbacks_ext_ref_idx').on(table.providerCode, table.externalRef),
    index('provider_callbacks_payment_idx').on(table.paymentId),
  ]
);

// 27. ManualVerificationAction
export const manualVerificationActions = pgTable(
  'manual_verification_actions',
  {
    id: text('id').primaryKey(), // mva_...
    paymentId: text('payment_id')
      .references(() => payments.id, { onDelete: 'cascade' })
      .notNull(),
    submissionId: text('submission_id').references(() => paymentSubmissions.id, {
      onDelete: 'set null',
    }),
    officerUserId: integer('officer_user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    decision: text('decision').notNull(), // 'approve' | 'reject' | 'mark_under_review'
    notes: text('notes').notNull(),
    evidenceId: text('evidence_id').references(() => verificationEvidence.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('manual_verification_payment_idx').on(table.paymentId)]
);

// 28. ApiRequestLog (Structured REST API telemetry without sensitive credentials)
export const apiRequestLogs = pgTable(
  'api_request_logs',
  {
    id: text('id').primaryKey(), // req_...
    correlationId: text('correlation_id').notNull(),
    merchantId: text('merchant_id').references(() => merchants.id, { onDelete: 'set null' }),
    apiKeyId: text('api_key_id'),
    environment: text('environment'),
    method: text('method').notNull(),
    path: text('path').notNull(),
    statusCode: integer('status_code').notNull(),
    latencyMs: integer('latency_ms').notNull().default(0),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('api_request_logs_merchant_idx').on(table.merchantId),
    index('api_request_logs_created_idx').on(table.createdAt),
    index('api_request_logs_corr_idx').on(table.correlationId),
  ]
);

// 29. BackgroundJobRun (Automation worker execution history)
export const backgroundJobRuns = pgTable(
  'background_job_runs',
  {
    id: text('id').primaryKey(), // job_...
    jobName: text('job_name').notNull(), // 'expire_stale_payments' | 'webhook_retry_queue' | 'monitor_receiving_accounts' | 'daily_reconciliation'
    status: text('status').notNull().default('completed'), // 'completed' | 'failed'
    itemsProcessed: integer('items_processed').notNull().default(0),
    summary: text('summary').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at').defaultNow().notNull(),
  },
  (table) => [index('background_job_runs_name_idx').on(table.jobName)]
);

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  merchants: many(merchants),
}));

export const merchantsRelations = relations(merchants, ({ one, many }) => ({
  owner: one(users, { fields: [merchants.ownerUserId], references: [users.id] }),
  sites: many(merchantSites),
  apiKeys: many(apiKeys),
  payments: many(payments),
  webhookEndpoints: many(webhookEndpoints),
  refunds: many(refunds),
}));

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  merchant: one(merchants, { fields: [payments.merchantId], references: [merchants.id] }),
  transactions: many(paymentTransactions),
  providerTransactions: many(providerTransactions),
  checkoutSessions: many(checkoutSessions),
  refunds: many(refunds),
}));
