# BanglaXpress PAY — Production Security Assessment

**Platform**: BanglaXpress PAY (`https://banglaxpress.store`)  
**Assessment Scope**: REST API (`v1`), Hosted Checkout, Merchant & Admin Dashboards, Webhook Engine, Provider Adapters, SDKs, and WooCommerce Plugin.

---

## 1. Executive Summary & Architectural Posture

BanglaXpress PAY operates exclusively as a **non-custodial payment automation, reference tracking, and verification platform**. Customer funds settle directly into configured receiving accounts. The platform does not pool user balances, issue stored-value wallets, or scrape unofficial MFS/banking portals.

---

## 2. Implemented Security Controls

### 2.1 Authentication & Tenant Isolation
- **Merchant API Authentication**: Uses `bxpay_test_` and `bxpay_live_` bearer keys stored strictly as SHA-256 hashes (`secretHash`). Raw keys are shown once on creation or rotation and verified using constant-time hashing.
- **Dashboard & Admin Authentication**: Verified Firebase ID tokens checked server-side on every `/api/dashboard/*` and `/api/admin/*` route. Every merchant route scopes queries by authenticated `merchant.ownerUserId`; admin operations enforce `role === 'admin'`.
- **Fail-Closed Verification Authority**: Customer redirects (`returnUrl`), browser state, and TrxID submissions alone can never mark a payment `succeeded`. Settlement requires either authorized official API evidence or an authenticated Admin Verification Officer action recorded with `verificationEvidence` and `auditLogs`.

### 2.2 Cryptography & Key Rotation
- **Sensitive Payload Encryption**: Receiving account metadata, provider credentials, and webhook signing secrets are encrypted at rest with **AES-256-GCM** (random 12-byte IV and authentication tag).
- **Zero-Downtime Key Rotation**: `server/core/crypto.ts` supports `CREDENTIAL_ENCRYPTION_KEY` for new encryption and `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` for seamless fallback decryption during key rotation windows.
- **Webhook Secret Rotation**: Merchants and platform admins can immediately rotate endpoint secrets (`whsec_...`) from the dashboard or API.
- **Secret Redaction**: PINs, OTPs, passwords, authorization tokens, and private keys are automatically stripped via `redactSensitiveFields` before audit logging.

### 2.3 API & Network Protections
- **Origin-Allowlist CORS**: Wildcard `*` CORS is disabled. `server.ts` permits only configured `banglaxpress.store` subdomains (`banglaxpress.store`, `pay.banglaxpress.store`, `checkout.banglaxpress.store`, `api.banglaxpress.store`, `docs.banglaxpress.store`), environment overrides (`CORS_ALLOWED_ORIGINS`), and local dev hosts when non-production.
- **SSRF Prevention**: `validateWebhookTargetUrl()` blocks non-HTTPS/HTTP schemes (HTTPS required in production), `localhost`, IPv6 loopback, RFC-1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.169.254`), and resolves hostnames via DNS to reject private IPs before dispatching outbound webhook HTTP requests.
- **Webhook Replay & Timing Protection**: Outbound payloads carry `X-BanglaXpress-Signature: t=<unix>,v1=<hmac_sha256>`. SDKs (`@banglaxpress/pay` and `banglaxpress/banglaxpress-php`) and the WooCommerce plugin enforce constant-time comparison and a 300-second replay timestamp window.
- **Idempotency & Rate Limiting**: `POST /v1/payments` hashes request bodies against `Idempotency-Key` to prevent duplicate payment creation. Public API routes enforce sliding-window rate limits with `X-RateLimit-*` headers and `X-Request-Id` / `X-Correlation-Id` tracing.

### 2.4 Financial Integrity & Anti-Duplication
- **Integer-Cent Monetary Arithmetic**: All BDT balances, receiving account caps, and refund remaining limits are converted to integer cents (`toCents`) before comparison.
- **Atomic TrxID Uniqueness**: PostgreSQL enforces a unique index `(paymentMethodCode, environment, normalizedTrxId)` in `transaction_reference_registry`, preventing replay of a single MFS/bank TrxID across multiple orders.
- **Strict State Machine**: Payment transitions enforce `VALID_PAYMENT_TRANSITIONS` with optimistic status-conditional updates (`WHERE id = ... AND status = ...`) inside ACID transactions.
- **Receipt & QR Upload Hardening**: Uploads accept only strict `image/png`, `image/jpeg`, or `image/webp` MIME types capped at 500 KB, rejecting SVG/HTML scripts.

---

## 3. Dependency Audit Summary

Executed `bun audit` against workspace dependencies:
- **Direct Runtime Server**: No direct vulnerable payment/auth middleware dependencies.
- **Transitive Tooling Findings**:
  1. `@grpc/grpc-js` (`<1.13.6` transitive advisory flagged inside Firebase/Google Cloud client dependency tree) — upgrade upstream Firebase/Google SDK lockfile revisions when published; gRPC channels run strictly inside trusted GCP/Firebase TLS connections.
  2. `esbuild` (`vite`/`tsx`/`drizzle-kit` dev/build-time tooling) — dev server only, never exposed in production build artifacts (`NODE_ENV=production` serves compiled static bundle via Express).

---

## 4. Open Provider Security Boundary

Live automated verification for `bKash`, `Nagad`, `Rocket`, and `BanglaQR` remains strictly gated as `NOT_CONFIGURED` / `SANDBOX_ONLY` until authorized merchant/acquiring API credentials are configured in Secret Manager. Unconfigured live payments safely route to `under_review` for manual officer verification.
