# BanglaXpress PAY — Production Deployment & Operations Guide

Official domain architecture:
- **Main Platform**: `https://banglaxpress.store`
- **Merchant & Admin Dashboard**: `https://pay.banglaxpress.store`
- **Hosted Checkout**: `https://checkout.banglaxpress.store`
- **Public REST API**: `https://api.banglaxpress.store/v1`
- **Developer Documentation**: `https://docs.banglaxpress.store`
- **Support Contact**: `support@banglaxpress.store`

---

## 1. Exact DNS Records Required

Configure the following records in your authoritative DNS provider (for example Cloudflare or Google Cloud DNS). Replace `<ORIGIN_IP>` with your Cloud Run Load Balancer IP (A record) or `<HOSTING_TARGET>` with your managed Cloud Run / CDN CNAME hostname:

| Type | Host / Name | Target / Value | Proxy / TLS | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `A` / `CNAME` | `@` (`banglaxpress.store`) | `<ORIGIN_IP>` or `<HOSTING_TARGET>` | TLS Full (Strict) | Main website & overview |
| `CNAME` | `pay` (`pay.banglaxpress.store`) | `banglaxpress.store` | TLS Full (Strict) | Merchant & Admin portal |
| `CNAME` | `checkout` (`checkout.banglaxpress.store`) | `banglaxpress.store` | TLS Full (Strict) | Hosted Checkout pages |
| `CNAME` | `api` (`api.banglaxpress.store`) | `banglaxpress.store` | TLS Full (Strict) | Public REST API (`/v1/*`) |
| `CNAME` | `docs` (`docs.banglaxpress.store`) | `banglaxpress.store` | TLS Full (Strict) | Developer Docs & OpenAPI JSON |
| `TXT` | `_bxpay-verify` | `bxpay-platform-verified` | DNS only | Platform domain verification |

> **Note**: Do **not** point `api.banglaxpress.store` through aggressive caching rules; keep API responses `Cache-Control: no-store`. If subdomains map to the same Cloud Run service, `src/App.tsx` automatically routes `pay.*` -> `/merchant`, `docs.*` -> `/docs`, and `checkout.*/cs_tok_*` -> Hosted Checkout, while `server.ts` serves `/v1/*` and `/api/v1/*` identically.

---

## 2. Environment Variables & Secret Manager Configuration

Store sensitive values in GCP Secret Manager (never commit secrets to Git):

```bash
NODE_ENV=production
PORT=3000

# Official Domains
APP_BASE_URL=https://banglaxpress.store
DASHBOARD_BASE_URL=https://pay.banglaxpress.store
CHECKOUT_BASE_URL=https://checkout.banglaxpress.store
API_BASE_URL=https://api.banglaxpress.store
DOCS_BASE_URL=https://docs.banglaxpress.store
SUPPORT_EMAIL=support@banglaxpress.store
CORS_ALLOWED_ORIGINS=https://banglaxpress.store,https://pay.banglaxpress.store,https://checkout.banglaxpress.store,https://docs.banglaxpress.store

# Cloud SQL PostgreSQL (asia-southeast1)
SQL_HOST=/cloudsql/<PROJECT>:<REGION>:<INSTANCE>
SQL_USER=<DB_USER>
SQL_PASSWORD=<SECRET_MANAGER_DB_PASS>
SQL_DB_NAME=<DB_NAME>

# Encryption Keys (64-char hex = 32 bytes AES-256-GCM)
CREDENTIAL_ENCRYPTION_KEY=<64_HEX_CHARS>
CREDENTIAL_ENCRYPTION_KEY_PREVIOUS=

# Platform Admin
PLATFORM_ADMIN_EMAIL=niloyrajib@gmail.com
```

### Zero-Downtime Encryption Key Rotation Procedure
1. Move the current active key value into `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS`.
2. Generate a new 32-byte key (`openssl rand -hex 32`) and set `CREDENTIAL_ENCRYPTION_KEY`.
3. Restart the service cleanly: new secrets encrypt with the new key while existing rows decrypt seamlessly via the previous key fallback.
4. Re-save provider configs or rotate webhook secrets as needed, then clear `CREDENTIAL_ENCRYPTION_KEY_PREVIOUS`.

---

## 3. Cloud SQL PostgreSQL & Backups
- **Region**: `asia-southeast1` (Singapore — lowest latency to Bangladesh).
- **Automated Daily Backups**: Enable daily automated snapshots + **Point-in-Time Recovery (PITR)** binary/WAL transaction logs retained for 7–30 days.
- **Schema Migrations**: Run `npx drizzle-kit push --force` (or Cloud SQL schema update) during maintenance windows before shifting traffic.

---

## 4. Build, Start & Reverse Proxy Routing

```bash
npm ci
npm run build
NODE_ENV=production node --import tsx server.ts
```

For Nginx or Cloud Load Balancer routing to port `3000`:
- `https://api.banglaxpress.store/v1/*` -> forwards to `http://127.0.0.1:3000/v1/*`
- `https://pay.banglaxpress.store/*`, `https://checkout.banglaxpress.store/*`, `https://docs.banglaxpress.store/*`, `https://banglaxpress.store/*` -> forward to `http://127.0.0.1:3000/*` with `X-Forwarded-Proto: https` and `X-Forwarded-For` preserved (`app.set('trust proxy', 1)` is active).

---

## 5. Health Checks & Rollback Plan
- **Liveness**: `GET /api/health` -> returns `200 OK` with official domain map.
- **Readiness**: `GET /api/health/ready` -> runs `SELECT 1` on PostgreSQL, returns `200` with latency + encryption status (or `503` if DB unreachable).
- **Rollback**: Re-route Cloud Run revision traffic (`gcloud run services update-traffic --to-revisions=<PREV_REV>=100`) and restore Cloud SQL PITR snapshot only if a schema incompatibility occurred.

---

## 6. Real-Transaction Verification Protocol (Owner Acceptance Checklist)

Once deployed on `banglaxpress.store`, complete this 13-step real-world dry run with a live BDT 10–20 order:

1. **Provision Keys & Verify Health**: Confirm `GET https://api.banglaxpress.store/api/health/ready` returns `status: "ready"`, `database: "connected"`, and `encryptionKeyConfigured: true`.
2. **Enable Live Merchant Mode**: Sign in to Admin Console (`https://pay.banglaxpress.store/admin`) and enable Live Processing for your own merchant store.
3. **Add Real Receiving Account**: Under Admin -> **Receiving Accounts**, add your authorized live bKash/Nagad/Rocket/Bank account with `environment = live`, checking both eligibility and commercial-terms attestations.
4. **Register Store Website**: Under **Websites & Domains**, register your live storefront hostname (e.g., `shop.banglaxpress.store`), copy the DNS TXT record, and mark verified.
5. **Generate Live API Key**: Under Merchant Portal -> **API Credentials**, switch to **Live Mode**, generate a `bxpay_live_...` secret key, and store it securely on your WooCommerce or backend server.
6. **Configure Signed Webhook**: Under **Webhooks**, register `https://yourstore.example.com/?wc-api=wc_gateway_banglaxpress` (for WooCommerce) or your HTTPS webhook handler and copy the `whsec_...` signing secret.
7. **Install WooCommerce Plugin (if WordPress)**: Upload `https://api.banglaxpress.store/api/downloads/woocommerce-plugin.zip`, enable BanglaXpress PAY in WooCommerce -> Settings -> Payments, and enter `bxpay_live_...` + `whsec_...`.
8. **Initiate Live Checkout**: Place a real BDT 10.00 order on your website and verify redirect to `https://checkout.banglaxpress.store/cs_tok_...`.
9. **Verify Account Assignment**: Confirm Hosted Checkout displays your real assigned receiving account number, instructions, and live countdown timer (with sandbox quick-simulate disabled).
10. **Send Actual Transfer & Submit TrxID**: Transfer BDT 10.00 to the displayed receiving account via your phone app and submit the exact `TrxID` + sender number on Hosted Checkout.
11. **Inspect & Approve on Verification Desk**: Open Admin Console -> **Manual Verification**, match the TrxID against your receiving account app/statement, enter your statement reference, and click **Approve & Verify Payment**.
12. **Confirm Signed Webhook Fulfillment**: Verify your website received `payment.succeeded` with a valid HMAC-SHA256 `X-BanglaXpress-Signature`, updated the WooCommerce/store order to **Processing/Completed**, and recorded the TrxID in order notes.
13. **Export Reconciliation Report**: Open Admin Console -> **Reconciliation**, filter by today's date, click **Export CSV**, and confirm the verified BDT 10.00 record matches your statement.
