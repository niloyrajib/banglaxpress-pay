import { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Check,
  Clock,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Upload,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { StatusText } from './StatusText.tsx';

interface CheckoutPayload {
  session: {
    id: string;
    token: string;
    status: string;
    selectedMethod: string;
    expiresAt: string;
  };
  merchant: {
    id: string;
    businessName: string;
    enabledPaymentMethods: string[];
  };
  supportEmail: string;
  paymentMethodConfig: {
    code: string;
    displayName: string;
    category: string;
    defaultInstructions: string;
    automaticVerificationAvailable: boolean;
  };
  receivingAccount: {
    id: string;
    displayName: string;
    accountNumber: string;
    accountNumberMasked: string;
    accountType: string;
    instructions: string;
    qrImageDataUrl: string | null;
  } | null;
  submissions: Array<{
    id: string;
    trxId: string;
    senderPhone: string | null;
    submittedAmountDecimal: string;
    currency: string;
    transactionAt: string;
    receiptNote: string | null;
    receiptImageValidated: boolean;
    status: string;
    createdAt: string;
  }>;
  payment: {
    id: string;
    merchantOrderRef: string;
    amount: string;
    currency: string;
    status: string;
    verificationStatus: string;
    verificationMethod: string | null;
    submittedTrxId: string | null;
    paymentMethod: string;
    environment: 'test' | 'live';
    isSimulated: boolean;
    description: string | null;
    originDomain: string;
    customerName: string;
    returnUrl: string;
    cancelUrl: string;
    paidAt: string | null;
  };
  provider: {
    code: string;
    externalRef: string | null;
    qrPayload: string | null;
    qrSvg: string | null;
    qrStandardLabel: string;
  };
}

function formatCountdown(expiresAtIso: string, nowMs: number): string {
  const diff = Math.max(0, Math.floor((new Date(expiresAtIso).getTime() - nowMs) / 1000));
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function HostedCheckoutView({
  token,
  onNavigate,
}: {
  token: string;
  onNavigate: (path: string) => void;
}) {
  const [data, setData] = useState<CheckoutPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // TrxID submission form state
  const [trxId, setTrxId] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [submittedAmount, setSubmittedAmount] = useState('');
  const [transactionAt, setTransactionAt] = useState(() => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });
  const [receiptNote, setReceiptNote] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState<string | null>(null);

  const loadSession = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(token)}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Checkout session unavailable.');
      } else {
        setData(json);
        setSubmittedAmount((prev) => prev || json.payment.amount);
      }
    } catch {
      setError('Unable to reach BanglaXpress PAY checkout service.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Poll status automatically while waiting for officer/provider verification
  useEffect(() => {
    if (!data) return;
    if (['submitted', 'verifying', 'under_review'].includes(data.payment.status)) {
      const poller = setInterval(() => {
        loadSession(true);
      }, 8000);
      return () => clearInterval(poller);
    }
  }, [data, loadSession]);

  const handleReceiptUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setReceiptDataUrl(null);
      setReceiptFileName(null);
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Receipt must be a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 500 * 1024) {
      setError('Receipt image must be 500KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReceiptDataUrl(reader.result);
        setReceiptFileName(file.name);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleTrxSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trxId: trxId.trim(),
          senderPhone: senderPhone.trim() || undefined,
          submittedAmount: Number(submittedAmount || data?.payment.amount),
          transactionAt: transactionAt ? new Date(transactionAt).toISOString() : new Date().toISOString(),
          receiptNote: receiptNote.trim() || undefined,
          receiptDataUrl: receiptDataUrl || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Failed to submit transaction reference.');
      } else {
        setNotice(
          `Transaction reference ${json.submission.trxId} submitted. Awaiting verification against receiving account.`
        );
        await loadSession(true);
      }
    } catch {
      setError('Network error while submitting transaction reference.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSandbox = async (outcome: 'approve' | 'fail') => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(token)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Payment verification failed.');
      } else {
        await loadSession(true);
      }
    } catch {
      setError('Network error while verifying payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(token)}/cancel`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Unable to cancel checkout.');
      } else {
        await loadSession(true);
      }
    } catch {
      setError('Network error while cancelling checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-8 space-y-4">
          <div className="h-5 w-48 bg-slate-200 rounded animate-pulse" />
          <div className="h-10 w-64 bg-slate-100 rounded animate-pulse" />
          <div className="h-48 w-full bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-2 text-red-700 font-medium text-sm mb-3">
            <XCircle className="w-4 h-4" />
            <span>Checkout Session Unavailable</span>
          </div>
          <p className="text-slate-600 text-sm mb-6">{error}</p>
          <button
            onClick={() => onNavigate('/merchant')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Merchant Portal</span>
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { payment, merchant, provider, session, receivingAccount, paymentMethodConfig, submissions, supportEmail } = data;
  const isTerminal =
    payment.status === 'succeeded' ||
    payment.status === 'cancelled' ||
    payment.status === 'expired' ||
    payment.status === 'refunded';
  const isAwaitingVerification =
    payment.status === 'submitted' ||
    payment.status === 'verifying' ||
    payment.status === 'under_review';
  const requiresPhone = ['bkash', 'nagad', 'rocket'].includes(payment.paymentMethod);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <button
            onClick={() => onNavigate('/')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            BanglaXpress PAY
          </button>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Lock className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
            <span>Hosted Checkout</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{payment.environment === 'test' ? 'Sandbox Mode' : 'Live Mode'}</span>
          </div>
          <button
            onClick={() => onNavigate('/merchant')}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            Back to Portal
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-10">
        {payment.environment === 'test' ? (
          <div className="mb-6 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900 leading-relaxed">
              <strong className="font-semibold">Sandbox Test Mode:</strong> Receiving accounts and QR payloads shown below are for integration testing only. No real money is moved in sandbox mode.
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="mb-6 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-900">
            {notice}
          </div>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Merchant & Order Summary */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">Payable directly to merchant</p>
              <h1 className="text-xl font-semibold text-slate-900">{merchant.businessName}</h1>
              <p className="text-xs text-slate-500 mt-1">
                Verified origin: <span className="font-mono text-slate-700">{payment.originDomain}</span>
              </p>
            </div>

            <div className="pt-5 border-t border-slate-100">
              <p className="text-xs text-slate-500 mb-1">Exact Payable Amount</p>
              <div className="text-3xl font-bold text-slate-900 font-mono tabular-nums">
                {payment.currency} {payment.amount}
              </div>
            </div>

            <dl className="pt-5 border-t border-slate-100 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Order Reference</dt>
                <dd className="font-mono text-slate-900 font-medium">{payment.merchantOrderRef}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Payment ID</dt>
                <dd className="font-mono text-slate-700">{payment.id}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Channel</dt>
                <dd className="font-medium text-slate-900">{paymentMethodConfig.displayName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Customer</dt>
                <dd className="text-slate-900">{payment.customerName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Time Remaining</dt>
                <dd className="inline-flex items-center gap-1 font-mono text-slate-900 font-medium tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>{isTerminal ? 'Closed' : formatCountdown(session.expiresAt, nowMs)}</span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Payment Status</dt>
                <dd>
                  <StatusText status={payment.status} simulated={payment.isSimulated} />
                </dd>
              </div>
              {payment.submittedTrxId ? (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Submitted TrxID</dt>
                  <dd className="font-mono text-slate-900">{payment.submittedTrxId}</dd>
                </div>
              ) : null}
            </dl>

            <div className="pt-4 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
              Non-custodial automation: funds transfer directly to the assigned receiving account. Need help? Contact{' '}
              <span className="font-mono text-slate-700">{supportEmail}</span>.
            </div>
          </section>

          {/* Right: Receiving Account, Instructions & TrxID Submission */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <QrCode className="w-5 h-5 text-emerald-700" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {paymentMethodConfig.displayName} Payment Instructions
                  </h2>
                  <p className="text-xs text-slate-500">
                    {paymentMethodConfig.automaticVerificationAvailable
                      ? 'Official provider API verification enabled'
                      : 'Direct receiving account transfer · Verification officer / provider check'}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500 uppercase">
                {payment.currency} · {payment.paymentMethod}
              </span>
            </div>

            {isTerminal ? (
              <div className="py-4 space-y-5">
                <div className="flex items-start gap-3">
                  {payment.status === 'succeeded' ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-6 h-6 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h3 className="text-lg font-semibold text-slate-900">
                      {payment.status === 'succeeded'
                        ? 'Payment Verified & Succeeded'
                        : `Payment ${payment.status.replace(/_/g, ' ')}`}
                    </h3>
                    <p className="text-sm text-slate-600 mt-1">
                      {payment.status === 'succeeded'
                        ? `Verified via ${payment.verificationMethod?.replace(/_/g, ' ') || 'verification engine'}. Signed webhook dispatched to merchant.`
                        : 'This checkout session is no longer active.'}
                    </p>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600 space-y-1">
                  <p className="font-medium text-slate-800">Merchant Integration Security Note</p>
                  <p>
                    Browser redirects never confirm payment alone. Merchant backends verify via{' '}
                    <code className="font-mono text-slate-900">GET /v1/payments/{payment.id}/status</code> or signed <code className="font-mono text-slate-900">payment.succeeded</code> webhooks.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    onClick={() => onNavigate('/merchant')}
                    className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors"
                  >
                    Return to Merchant Portal
                  </button>
                  {(() => {
                    const targetHref = payment.status === 'succeeded' ? payment.returnUrl : payment.cancelUrl;
                    const safeHref = /^https?:\/\//i.test(targetHref) ? targetHref : '#';
                    return (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        Continue to Merchant Site
                      </a>
                    );
                  })()}
                </div>
              </div>
            ) : isAwaitingVerification ? (
              <div className="py-4 space-y-5">
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-blue-900">
                      <ShieldCheck className="w-4 h-4 text-blue-700" />
                      <span>Transaction Reference Submitted — Verification Pending</span>
                    </div>
                    <StatusText status={payment.status} />
                  </div>
                  <p className="text-xs text-blue-900/80 leading-relaxed">
                    Your reference <span className="font-mono font-semibold">{payment.submittedTrxId}</span> has been recorded.{' '}
                    {payment.status === 'under_review'
                      ? 'A verification officer is inspecting the receiving account statement before confirming settlement.'
                      : 'The receiving account is being verified. Once approved, the merchant website will receive a signed payment.succeeded webhook automatically.'}
                  </p>
                  {submissions[0] ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-blue-200/70 text-xs">
                      <div>
                        <div className="text-blue-700">Submitted TrxID</div>
                        <div className="font-mono font-semibold text-blue-950">{submissions[0].trxId}</div>
                      </div>
                      <div>
                        <div className="text-blue-700">Submitted Amount</div>
                        <div className="font-mono font-semibold tabular-nums text-blue-950">
                          {submissions[0].currency} {submissions[0].submittedAmountDecimal}
                        </div>
                      </div>
                      {submissions[0].senderPhone ? (
                        <div>
                          <div className="text-blue-700">Sender Number</div>
                          <div className="font-mono text-blue-950">{submissions[0].senderPhone}</div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => loadSession(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Verification Status</span>
                  </button>
                  <button
                    disabled={submitting}
                    onClick={handleCancel}
                    className="px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg"
                  >
                    Cancel Session
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Assigned Receiving Account Card */}
                {receivingAccount ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium text-slate-500">
                          Assigned Receiving Account ({receivingAccount.accountType.replace(/_/g, ' ')})
                        </div>
                        <div className="text-sm font-semibold text-slate-900">
                          {receivingAccount.displayName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(receivingAccount.accountNumber);
                          setCopiedAccount(true);
                          setTimeout(() => setCopiedAccount(false), 1800);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-100"
                      >
                        {copiedAccount ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedAccount ? 'Copied' : 'Copy Account'}</span>
                      </button>
                    </div>
                    <div className="font-mono text-base font-bold text-slate-900 select-all">
                      {receivingAccount.accountNumber}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {receivingAccount.instructions || paymentMethodConfig.defaultInstructions}
                    </p>
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600">
                    {paymentMethodConfig.defaultInstructions}
                  </div>
                )}

                {/* QR Display (uploaded receiving account QR OR BanglaQR SVG) */}
                {(receivingAccount?.qrImageDataUrl || provider.qrSvg) ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                    <div className="border border-slate-200 rounded-lg p-3 bg-white flex flex-col items-center justify-center">
                      {receivingAccount?.qrImageDataUrl ? (
                        <img
                          src={receivingAccount.qrImageDataUrl}
                          alt="Receiving account QR"
                          className="w-44 h-44 object-contain"
                        />
                      ) : provider.qrSvg ? (
                        <img
                          src={`data:image/svg+xml;utf8,${encodeURIComponent(provider.qrSvg)}`}
                          alt="BanglaXpress PAY QR code"
                          className="w-44 h-44 object-contain"
                        />
                      ) : null}
                      <p className="text-[11px] font-mono text-slate-500 text-center mt-2">
                        {receivingAccount?.qrImageDataUrl ? 'RECEIVING ACCOUNT QR' : provider.qrStandardLabel}
                      </p>
                    </div>
                    <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
                      <p className="font-medium text-slate-900">Step 1: Complete Payment</p>
                      <p>
                        Send exactly <span className="font-mono font-semibold text-slate-900">{payment.currency} {payment.amount}</span> to the receiving account shown above.
                      </p>
                      <p className="font-medium text-slate-900 pt-1">Step 2: Submit Transaction ID</p>
                      <p>
                        Enter your <code className="font-mono text-slate-900">TrxID</code> and transfer details below so BanglaXpress PAY can verify the payment.
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* Customer TrxID Submission Form */}
                <form onSubmit={handleTrxSubmit} className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="text-sm font-semibold text-slate-900">
                    Submit Transaction Reference (TrxID)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Transaction ID (TrxID) *
                      </label>
                      <input
                        type="text"
                        required
                        value={trxId}
                        onChange={(e) => setTrxId(e.target.value)}
                        placeholder="e.g. BKA9X72LM4"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Sender Phone Number {requiresPhone ? '*' : '(optional)'}
                      </label>
                      <input
                        type="text"
                        required={requiresPhone}
                        value={senderPhone}
                        onChange={(e) => setSenderPhone(e.target.value)}
                        placeholder="017XXXXXXXX"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Sent Amount ({payment.currency}) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={submittedAmount}
                        onChange={(e) => setSubmittedAmount(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Transaction Date & Time *
                      </label>
                      <input
                        type="datetime-local"
                        required
                        value={transactionAt}
                        onChange={(e) => setTransactionAt(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Receipt Note (optional)
                      </label>
                      <input
                        type="text"
                        value={receiptNote}
                        onChange={(e) => setReceiptNote(e.target.value)}
                        placeholder="Sender name or branch reference"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Receipt Screenshot (PNG/JPG/WebP, max 500KB)
                      </label>
                      <label className="flex items-center gap-2 px-3 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 text-slate-700">
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {receiptFileName || 'Attach screenshot (optional)'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleReceiptUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      disabled={submitting}
                      type="submit"
                      className="px-5 py-2.5 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {submitting ? 'Submitting...' : 'Submit Payment Reference'}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCancel}
                      className="px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      Cancel Session
                    </button>
                  </div>
                </form>

                {/* Sandbox-Only Quick Simulation Bar */}
                {payment.environment === 'test' ? (
                  <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50 rounded-lg p-3">
                    <span className="text-[11px] text-slate-600">
                      Sandbox Test Mode Quick Simulation (disabled in Live Mode):
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleConfirmSandbox('approve')}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
                      >
                        Simulate Approval
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleConfirmSandbox('fail')}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-md hover:bg-slate-100 disabled:opacity-50"
                      >
                        Simulate Decline
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
