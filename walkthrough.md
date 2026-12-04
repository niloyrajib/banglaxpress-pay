# BanglaXpress PAY — Verification & Security Walkthrough

# Security Summary

Across the Phase 3–5 implementation of BanglaXpress PAY (`banglaxpress.store`), the platform enforces strict non-custodial boundaries, strong credential cryptography, strict origin allowlisting, atomic transaction integrity, and fail-closed verification rules. Automated verification suites and dependency checks were completed before finalizing the build.

### Verified Security Controls
1. **Strict Origin-Allowlist CORS & Security Headers**: Outgoing responses enforce `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict origin allowlists covering `banglaxpress.store`, `pay.banglaxpress.store`, `checkout.banglaxpress.store`, `api.banglaxpress.store`, and `docs.banglaxpress.store` without wildcard credentials.
2. **Webhook Secret Rotation & SSRF Blocking**: Outbound webhook targets reject private IPs, loopback interfaces, cloud metadata hosts, and unencrypted HTTP URLs in production. Endpoint signing secrets (`whsec_...`) are encrypted at rest with AES-256-GCM and support one-click zero-downtime secret rotation.
3. **Encryption Key Rotation Support**: AES-256-GCM credential storage supports active `CREDENTIAL_ENCRYPTION_KEY` plus fallback `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` for seamless key rotation.
4. **Atomic TrxID Replay Protection & Non-Custodial Authority**: Duplicate transaction IDs are rejected atomically by a PostgreSQL unique constraint, live mode prohibits simulation shortcuts, and SVG QR payloads render cleanly through `<img>` data URIs without raw HTML injection.
5. **Authorization & Audit Logging**: Every dashboard, admin, webhook rotation, website modification, reconciliation export, and background automation trigger enforces authenticated ownership or administrator privileges and appends immutable audit entries.

---

## PoC Verification

- **End-to-End Integration Suite (`npm test`)**: Executed Vitest + Supertest against live Cloud SQL PostgreSQL covering:
  - Cryptographic API key generation/hashing, AES-256-GCM encryption + key-rotation fallback decryption, PIN/OTP redaction, HMAC-SHA256 webhook signing + replay window expiry, and SSRF IP/domain rejection.
  - Full 5-step acceptance lifecycle (`POST /v1/payments`, idempotency replay/conflict, Hosted Checkout retrieval, TrxID duplicate blocking, amount-mismatch `under_review` routing, manual verification officer approval with evidence, receiving account daily usage increment, and HMAC-signed `payment.succeeded` webhook delivery).
  - Phase 3–5 REST API routes (`/v1/payment-methods`, paginated `/v1/payments`, `GET/POST/DELETE /v1/webhooks`), correlation IDs (`X-Request-Id`), webhook secret rotation, automation jobs (`expireStalePayments`, `processWebhookRetryQueue`, `monitorReceivingAccounts`), strict CORS origin checks, and WooCommerce plugin ZIP archive serving (`/api/downloads/woocommerce-plugin.zip`).
- **Dependency Audit (`bun audit`)**: Confirmed zero direct server vulnerabilities; remaining advisories are isolated to transitive gRPC client sub-dependencies inside Firebase/Cloud SDKs and build-time `esbuild` tooling.
- **Domain Verification Scan**: Verified zero non-`.store` official domain references across application source, documentation, SDKs, OpenAPI spec, and tests.
