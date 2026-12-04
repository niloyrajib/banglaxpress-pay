import { useEffect, useState } from 'react';
import { BookOpen, Code2, Copy, Check, Download, Globe, ShieldAlert, Webhook } from 'lucide-react';

interface OpenApiDoc {
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string; description: string }>;
  paths: Record<string, Record<string, { summary: string }>>;
}

const NODE_SNIPPET = `import { BanglaXpress } from '@banglaxpress/pay';

const bxpay = new BanglaXpress({
  apiKey: process.env.BXPAY_SECRET_KEY!, // bxpay_test_... or bxpay_live_...
  baseUrl: 'https://api.banglaxpress.store/v1',
  timeoutMs: 15000,
  maxRetries: 2,
});

const payment = await bxpay.payments.create(
  {
    amount: 1450.0,
    currency: 'BDT',
    merchantOrderRef: 'ORD-2026-10042',
    paymentMethod: 'bkash', // bkash | nagad | rocket | banglaqr | bank_transfer
    originDomain: 'banglaxpress.store',
    returnUrl: 'https://banglaxpress.store/checkout/complete',
    cancelUrl: 'https://banglaxpress.store/checkout/cancel',
    customer: {
      name: 'Amina Rahman',
      email: 'amina@banglaxpress.store',
      phone: '+8801700000000',
    },
  },
  { idempotencyKey: 'idem-order-10042' }
);

// Redirect shopper to payment.checkoutUrl -> https://checkout.banglaxpress.store/...`;

const JS_SNIPPET = `import {
  initializeCheckoutSession,
  redirectToBanglaXpressCheckout,
  handleCheckoutReturn,
  pollPaymentStatusFromBackend,
} from '@banglaxpress/checkout';

// Never store bxpay_test_ or bxpay_live_ keys in browser code.
const session = await initializeCheckoutSession('/api/orders/create-payment', {
  orderId: 'ORD-2026-10042',
});

redirectToBanglaXpressCheckout({ checkoutUrl: session.checkoutUrl });

// On return URL: parse query state, then confirm status from your own backend:
const ret = handleCheckoutReturn();
if (ret.paymentId) {
  const status = await pollPaymentStatusFromBackend(\`/api/orders/\${ret.paymentId}/status\`);
  console.log('Verified server status:', status.status);
}`;

const PHP_SNIPPET = `<?php
require 'vendor/autoload.php';

use BanglaXpress\\Pay\\Client;

$client = new Client($_ENV['BXPAY_SECRET_KEY'], [
    'baseUrl' => 'https://api.banglaxpress.store/v1',
    'timeout' => 15,
    'retries' => 2,
]);

$payment = $client->payments->create([
    'amount' => 1450.00,
    'currency' => 'BDT',
    'merchantOrderRef' => 'ORD-2026-10042',
    'paymentMethod' => 'bkash',
    'originDomain' => 'banglaxpress.store',
    'returnUrl' => 'https://banglaxpress.store/checkout/complete',
    'cancelUrl' => 'https://banglaxpress.store/checkout/cancel',
    'customer' => [
        'name' => 'Amina Rahman',
        'email' => 'amina@banglaxpress.store',
    ],
], 'idem-order-10042');

header('Location: ' . $payment->checkoutUrl);

// In your webhook controller:
$isValid = Client::verifyWebhookSignature(
    $_ENV['BXPAY_WEBHOOK_SECRET'],
    $_SERVER['HTTP_X_BANGLAXPRESS_SIGNATURE'] ?? '',
    file_get_contents('php://input')
);`;

const WEBHOOK_EVENTS = [
  { event: 'payment.created', desc: 'Payment intent created and receiving account assigned.' },
  { event: 'payment.submitted', desc: 'Customer submitted TrxID and transfer details on checkout.' },
  { event: 'payment.verifying', desc: 'Verification engine started official API or officer inspection.' },
  { event: 'payment.succeeded', desc: 'Payment verified against receiving account evidence or official API.' },
  { event: 'payment.failed', desc: 'Verification failed or rejected by verification officer.' },
  { event: 'payment.under_review', desc: 'Flagged for manual officer inspection (amount mismatch or pending API).' },
  { event: 'payment.expired', desc: 'Checkout session expired prior to verification.' },
  { event: 'payment.cancelled', desc: 'Payment intent cancelled by merchant or customer.' },
  { event: 'refund.succeeded', desc: 'Full or partial refund confirmed and recorded.' },
  { event: 'refund.updated', desc: 'Refund status transitioned after review or provider confirmation.' },
];

const DOC_SECTIONS = [
  { id: 'intro', title: '1. Introduction & Official Architecture', body: 'BanglaXpress PAY runs on dedicated official endpoints under banglaxpress.store: banglaxpress.store (platform), pay.banglaxpress.store (merchant & admin dashboard), checkout.banglaxpress.store (hosted checkout), api.banglaxpress.store (REST API v1), and docs.banglaxpress.store (documentation).' },
  { id: 'non-custodial', title: '2. Non-Custodial Verification Model', body: 'Customer funds go directly to configured receiving accounts (bKash, Nagad, Rocket, BanglaQR, Bank Transfer). BanglaXpress PAY manages payment instructions, TrxID capture, verification rules, ledger tracking, and signed webhook notifications.' },
  { id: 'auth', title: '3. Authentication & Correlation IDs', body: 'Authenticate server-to-server calls using Authorization: Bearer bxpay_test_... or bxpay_live_.... Every API call accepts and returns X-Request-Id / X-Correlation-Id for end-to-end auditability.' },
  { id: 'environments', title: '4. Test vs Live Environments', body: 'Keys prefixed bxpay_test_ operate exclusively against sandbox receiving accounts and simulated outcomes. Keys prefixed bxpay_live_ require verified domains, live-enabled merchants, and attested live receiving accounts.' },
  { id: 'methods', title: '5. Supported Payment Channels', body: 'Query GET /v1/payment-methods dynamically to inspect enabled channels, category (mfs, qr, bank), and whether automatic API verification or manual officer review is active.' },
  { id: 'create-payment', title: '6. Create Payment & Idempotency', body: 'Call POST /v1/payments with Idempotency-Key set to your unique order request ID. Replays with identical payloads return the original payment with X-Idempotent-Replay: true; mismatched payloads return 409 Conflict.' },
  { id: 'checkout', title: '7. Hosted Checkout Redirect', body: 'Redirect shoppers to payment.checkoutUrl (e.g. https://checkout.banglaxpress.store/cs_tok_...). Never embed secret keys or override return domains outside verified merchant websites.' },
  { id: 'submission', title: '8. TrxID Reference Submission', body: 'Customers submit their TrxID, sender mobile number, and payable amount on Hosted Checkout or via server-side POST /v1/payments/:id/submit. Duplicate TrxIDs are rejected atomically by a unique database index.' },
  { id: 'lifecycle', title: '9. Verification & Lifecycle States', body: 'Payments transition strictly through created -> pending -> submitted / under_review -> verifying -> succeeded / failed / expired / cancelled -> refunded / partially_refunded.' },
  { id: 'status-check', title: '10. Authoritative Status Verification', body: 'Always call GET /v1/payments/:id/status from your backend or wait for a signed webhook before fulfilling digital or physical orders.' },
  { id: 'list-payments', title: '11. List & Filter Payments', body: 'Paginate merchant ledger queries using GET /v1/payments?page=1&limit=20&status=succeeded&paymentMethod=bkash&merchantOrderRef=...' },
  { id: 'webhooks-api', title: '12. Webhook Endpoint Management', body: 'Manage subscribed HTTPS endpoints programmatically via GET /v1/webhooks, POST /v1/webhooks, and DELETE /v1/webhooks/:webhookId or rotate signing secrets anytime from pay.banglaxpress.store.' },
  { id: 'signatures', title: '13. HMAC-SHA256 Signatures & Replay Protection', body: 'Compute HMAC-SHA256 over "${timestamp}.${rawBody}" with your endpoint whsec_... secret, compare in constant time against X-BanglaXpress-Signature (t=...,v1=...), and reject timestamps older than 300 seconds.' },
  { id: 'refunds', title: '14. Refunds & Adjustments', body: 'Issue full or partial BDT refunds up to remaining captured balance via POST /v1/refunds with integer-cent precision checks.' },
  { id: 'errors', title: '15. Standardized Error Responses', body: 'Errors return structured JSON envelopes containing error.code, error.message, correlationId, and actionable HTTP codes (400, 401, 403, 404, 409, 410, 429).' },
  { id: 'rate-limits', title: '16. Rate Limiting & Exponential Backoff', body: 'Responses include X-RateLimit-Limit, X-RateLimit-Remaining, and X-RateLimit-Reset. Failed webhooks automatically enter a scheduled exponential-backoff retry queue (1m, 5m, 15m, 60m, 240m).' },
  { id: 'php-sdk', title: '17. Official PHP 8.1+ SDK', body: 'Install via Composer package banglaxpress/banglaxpress-php. Provides BanglaXpress\\Pay\\Client with resource namespaces ($client->payments, $client->paymentMethods, $client->webhooks) and Client::verifyWebhookSignature().' },
  { id: 'node-js-sdks', title: '18. Node.js & Browser JS SDKs', body: 'Use @banglaxpress/pay on Node.js 20+ servers for secret API calls and @banglaxpress/checkout in browsers for zero-secret redirect and return-status polling.' },
  { id: 'woocommerce', title: '19. WordPress / WooCommerce Plugin', body: 'Install banglaxpress-pay.zip in WordPress Plugins -> Add New -> Upload Plugin. Supports Classic & Checkout Blocks, WooCommerce HPOS, Test/Live modes, Order Note TrxID logging, and signed webhook fulfillment.' },
  { id: 'security', title: '20. Security Best Practices & Troubleshooting', body: 'Never trust browser returnUrl parameters alone, keep whsec_ and bxpay_ keys in server env vars, verify domain DNS TXT ownership before live mode, and monitor X-Request-Id in Admin System Health.' },
];

export function DeveloperDocsView() {
  const [spec, setSpec] = useState<OpenApiDoc | null>(null);
  const [sdkTab, setSdkTab] = useState<'node' | 'js' | 'php'>('node');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch('/api/docs/openapi.json')
      .then((r) => r.json())
      .then((d) => setSpec(d))
      .catch(() => setSpec(null));
  }, []);

  const currentCode = sdkTab === 'node' ? NODE_SNIPPET : sdkTab === 'js' ? JS_SNIPPET : PHP_SNIPPET;

  const copyCode = async () => {
    await navigator.clipboard.writeText(currentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <div className="text-xs font-mono text-emerald-700">https://docs.banglaxpress.store</div>
          <h2 className="text-2xl font-semibold text-slate-900 mt-1">
            Developer Documentation, Official SDKs & WooCommerce Plugin
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Complete OpenAPI 3.1 contract, PHP / Node.js / Browser JS SDKs, signed webhook verification, and WooCommerce plugin distribution for BanglaXpress PAY.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <a
            href="/api/downloads/woocommerce-plugin.zip"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>WooCommerce Plugin (.zip)</span>
          </a>
          <a
            href="/api/docs/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>OpenAPI 3.1 JSON</span>
          </a>
        </div>
      </div>

      {/* Official Domain Endpoints Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: 'Main Website', url: 'https://banglaxpress.store' },
          { label: 'Merchant Dashboard', url: 'https://pay.banglaxpress.store' },
          { label: 'Hosted Checkout', url: 'https://checkout.banglaxpress.store' },
          { label: 'Public REST API', url: 'https://api.banglaxpress.store/v1' },
          { label: 'Support', url: 'support@banglaxpress.store' },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Globe className="w-3 h-3 text-emerald-700" />
              <span>{item.label}</span>
            </div>
            <div className="font-mono text-xs text-slate-900 mt-1 break-all">{item.url}</div>
          </div>
        ))}
      </section>

      {/* SDK Code Viewer */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">Official Integration SDKs</h3>
          </div>
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {(['node', 'js', 'php'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setSdkTab(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  sdkTab === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab === 'node' ? 'Node.js (@banglaxpress/pay)' : tab === 'js' ? 'Browser JS (@banglaxpress/checkout)' : 'PHP 8.1+ (banglaxpress-php)'}
              </button>
            ))}
          </div>
        </div>
        <div className="bg-slate-900 text-slate-100 p-6 relative">
          <button
            onClick={copyCode}
            className="absolute top-4 right-4 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <pre className="font-mono text-xs leading-relaxed overflow-x-auto pr-20">
            <code>{currentCode}</code>
          </pre>
        </div>
      </section>

      {/* 20-Section Developer Guide */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Complete Platform Guide (20 Sections)</h3>
          <span className="text-xs text-slate-500">v1.2.0 · banglaxpress.store</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-slate-200">
          {DOC_SECTIONS.map((sec) => (
            <div key={sec.id} id={sec.id} className="bg-white p-5 space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-900">{sec.title}</h4>
              <p className="text-xs text-slate-600 leading-relaxed">{sec.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* OpenAPI Endpoints */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Public REST API Endpoints</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Production base URL: <span className="font-mono text-slate-800">https://api.banglaxpress.store/v1</span> · Local sandbox: <span className="font-mono text-slate-800">/api/v1</span>
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">Bearer bxpay_test_...</span>
        </div>
        <div className="divide-y divide-slate-100">
          {spec
            ? Object.entries(spec.paths).flatMap(([path, methods]) =>
                Object.entries(methods).map(([method, meta]) => (
                  <div
                    key={`${method}-${path}`}
                    className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`font-mono text-xs font-semibold w-14 ${
                          method.toUpperCase() === 'POST'
                            ? 'text-emerald-700'
                            : method.toUpperCase() === 'DELETE'
                            ? 'text-red-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {method.toUpperCase()}
                      </span>
                      <span className="font-mono text-xs text-slate-900">{path}</span>
                    </div>
                    <span className="text-xs text-slate-600">{meta.summary}</span>
                  </div>
                ))
              )
            : null}
        </div>
      </section>

      {/* Webhook Events Reference */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <Webhook className="w-4 h-4 text-emerald-700" />
          <h3 className="text-sm font-semibold text-slate-900">Signed Webhook Event Catalog</h3>
        </div>
        <div className="divide-y divide-slate-100">
          {WEBHOOK_EVENTS.map((ev) => (
            <div key={ev.event} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="font-mono font-medium text-slate-900">{ev.event}</span>
              <span className="text-slate-600">{ev.desc}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Webhook Signature Verification & Regulatory Notice */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ShieldAlert className="w-4 h-4 text-emerald-700" />
          <span>Webhook Signature & Non-Custodial Verification Policy</span>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Every webhook event carries <code className="font-mono text-slate-900">X-BanglaXpress-Signature: t=...,v1=...</code>, <code className="font-mono text-slate-900">X-BanglaXpress-Event-Id</code>, and <code className="font-mono text-slate-900">X-BanglaXpress-Timestamp</code> computed with HMAC-SHA256 over <code className="font-mono text-slate-900">{`\${timestamp}.\${rawBody}`}</code>. Never mark an order paid from a browser redirect URL or unverified TrxID submission; wait for <code className="font-mono text-slate-900">payment.succeeded</code> or verify via <code className="font-mono text-slate-900">GET /v1/payments/:id/status</code>. Questions: <span className="font-mono text-slate-800">support@banglaxpress.store</span>.
        </p>
      </section>
    </div>
  );
}
