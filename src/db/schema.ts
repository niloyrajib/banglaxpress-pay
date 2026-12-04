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
