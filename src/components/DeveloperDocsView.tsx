import { useEffect, useState } from 'react';
import { BookOpen, Code2, Copy, Check, ShieldAlert } from 'lucide-react';

interface OpenApiDoc {
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string; description: string }>;
  paths: Record<string, Record<string, { summary: string }>>;
}

const NODE_SNIPPET = `import { BanglaXpressPayClient } from '@banglaxpress/pay-node';

const bxpay = new BanglaXpressPayClient({
  apiKey: process.env.BXPAY_SECRET_KEY!, // bxpay_test_...
  baseUrl: 'https://api.banglaxpress.com/v1',
});

const payment = await bxpay.createPayment({
  amount: 1450.0,
  currency: 'BDT',
  merchantOrderRef: 'ORD-2026-10042',
  paymentMethod: 'banglaqr',
  originDomain: 'shop.example.com',
  returnUrl: 'https://shop.example.com/checkout/complete',
  cancelUrl: 'https://shop.example.com/checkout/cancel',
  customer: {
    name: 'Amina Rahman',
    email: 'amina@example.com',
    phone: '+8801700000000',
  },
  idempotencyKey: 'idem-order-10042',
});`;

const JS_SNIPPET = `import { redirectToBanglaXpressCheckout } from '@banglaxpress/pay-js';

// Never store bxpay_test_ or bxpay_live_ keys in frontend code.
// Fetch the server-created hostedCheckoutUrl from your backend first:
const res = await fetch('/api/orders/create-payment', { method: 'POST' });
const { checkoutUrl } = await res.json();

redirectToBanglaXpressCheckout({ checkoutUrl });`;

const PHP_SNIPPET = `<?php
require 'vendor/autoload.php';

$client = new \\BanglaXpressPay\\Client($_ENV['BXPAY_SECRET_KEY']);
$payment = $client->createPayment([
    'amount' => 1450.00,
    'currency' => 'BDT',
    'merchantOrderRef' => 'ORD-2026-10042',
    'paymentMethod' => 'banglaqr',
    'originDomain' => 'shop.example.com',
    'returnUrl' => 'https://shop.example.com/checkout/complete',
    'cancelUrl' => 'https://shop.example.com/checkout/cancel',
    'customer' => [
        'name' => 'Amina Rahman',
        'email' => 'amina@example.com',
    ],
], 'idem-order-10042');`;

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
          <h2 className="text-2xl font-semibold text-slate-900">
            API Reference & Official SDKs
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            OpenAPI 3.1 contract for BanglaXpress PAY REST endpoints, webhook HMAC-SHA256 verification, and server-side integration libraries.
          </p>
        </div>
        <a
          href="/api/docs/openapi.json"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Download OpenAPI 3.1 JSON</span>
        </a>
      </div>

      {/* SDK Code Viewer */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">Integration SDKs</h3>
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
                {tab === 'node' ? 'Node.js' : tab === 'js' ? 'Browser JS' : 'PHP'}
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

      {/* OpenAPI Endpoints */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Public REST API Endpoints</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Production base URL: <span className="font-mono text-slate-800">https://api.banglaxpress.com/v1</span> · Local sandbox: <span className="font-mono text-slate-800">/api/v1</span>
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
                          method.toUpperCase() === 'POST' ? 'text-emerald-700' : 'text-slate-700'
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

      {/* Webhook Signature Verification & Regulatory Notice */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ShieldAlert className="w-4 h-4 text-emerald-700" />
          <span>Webhook Signature & Payment Verification Policy</span>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Every webhook event carries an <code className="font-mono text-slate-900">X-BanglaXpress-Signature: t=...,v1=...</code> header computed with HMAC-SHA256 over <code className="font-mono text-slate-900">{`\${timestamp}.\${rawBody}`}</code>. Never mark an order paid from a browser redirect URL; always verify against the signed webhook or <code className="font-mono text-slate-900">GET /v1/payments/:id/status</code>.
        </p>
      </section>
    </div>
  );
}
