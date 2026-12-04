# BanglaXpress PAY – WooCommerce Plugin Installation Guide

- **Plugin ZIP**: `packages/woocommerce-banglaxpress-pay/dist/banglaxpress-pay.zip` (also downloadable from `/api/downloads/woocommerce-plugin.zip`)
- **API Endpoint Used**: `https://api.banglaxpress.store/v1`
- **Hosted Checkout Used**: `https://checkout.banglaxpress.store`

## Requirements
- WordPress 6.0+
- WooCommerce 7.0+ (HPOS and Checkout Blocks supported)
- PHP 8.1+ with `curl`, `json`, and `openssl` enabled

## Setup Steps
1. Log in to **WordPress Admin -> Plugins -> Add New -> Upload Plugin**.
2. Upload `banglaxpress-pay.zip` and click **Activate Plugin**.
3. Open **WooCommerce -> Settings -> Payments -> BanglaXpress PAY**.
4. Choose **Test / Sandbox Mode** for initial integration testing or **Live Production Mode** after your merchant account and receiving accounts are enabled.
5. Paste your **Sandbox Secret Key** (`bxpay_test_...`) or **Live Secret Key** (`bxpay_live_...`) generated inside `https://pay.banglaxpress.store`.
6. Register your WordPress store domain inside `https://pay.banglaxpress.store` -> Websites.
7. Copy the Webhook URL shown in WooCommerce settings (`https://your-store.example/wc-api/wc_gateway_banglaxpress`) and register it inside `https://pay.banglaxpress.store` -> Webhooks, then paste the **Webhook Signing Secret** (`whsec_...`) back into WooCommerce.
8. Only orders whose `payment.succeeded` webhook passes HMAC-SHA256 verification and matches `GET /v1/payments/{id}/status` are automatically marked Paid.
