import { useEffect, useState, useCallback } from 'react';
import { ArrowLeft, CheckCircle2, Lock, QrCode, ShieldCheck, XCircle, AlertTriangle } from 'lucide-react';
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
  payment: {
    id: string;
    merchantOrderRef: string;
    amount: string;
    currency: string;
    status: string;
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
  const [submitting, setSubmitting] = useState(false);

  const loadSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(token)}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Checkout session unavailable.');
      } else {
        setData(json);
      }
    } catch {
      setError('Unable to reach BanglaXpress PAY checkout service.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const handleConfirm = async (outcome: 'approve' | 'fail') => {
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
        await loadSession();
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
        await loadSession();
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

  const { payment, merchant, provider, session } = data;
  const isTerminal =
    payment.status === 'succeeded' ||
    payment.status === 'cancelled' ||
    payment.status === 'expired' ||
    payment.status === 'refunded';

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
        {payment.isSimulated ? (
          <div className="mb-6 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900 leading-relaxed">
              <strong className="font-semibold">Sandbox Simulation Environment:</strong> No real money is moved. The QR payload below is a test-only EMVCo structure and is not an official live Bangladesh Bank BanglaQR payment instrument.
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Merchant & Order Summary */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">Payable to</p>
              <h1 className="text-xl font-semibold text-slate-900">{merchant.businessName}</h1>
              <p className="text-xs text-slate-500 mt-1">
                Verified origin: <span className="font-mono text-slate-700">{payment.originDomain}</span>
              </p>
            </div>

            <div className="pt-5 border-t border-slate-100">
              <p className="text-xs text-slate-500 mb-1">Total Payable Amount</p>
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
                <dt className="text-slate-500">Customer</dt>
                <dd className="text-slate-900">{payment.customerName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Session Expires</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {new Date(session.expiresAt).toLocaleTimeString()}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Current Status</dt>
                <dd>
                  <StatusText status={payment.status} simulated={payment.isSimulated} />
                </dd>
              </div>
            </dl>
          </section>

          {/* Right: Payment Method & Provider Verification */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <QrCode className="w-5 h-5 text-emerald-700" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    BanglaQR Payment Method
                  </h2>
                  <p className="text-xs text-slate-500">
                    {provider.qrStandardLabel}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500">BDT · QR</span>
            </div>

            {isTerminal ? (
              <div className="py-6 space-y-5">
                <div className="flex items-start gap-3">
                  {payment.status === 'succeeded' ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-6 h-6 text-slate-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h3 className="text-lg font-semibold text-slate-900">
                      {payment.status === 'succeeded'
                        ? 'Payment Independently Verified'
                        : `Payment ${payment.status.replace(/_/g, ' ')}`}
                    </h3>
                    <p className="text-sm text-slate-600 mt-1">
                      {payment.status === 'succeeded'
                        ? 'Server-side provider inquiry confirmed this transaction and recorded an immutable ledger event.'
                        : 'This checkout session is no longer active.'}
                    </p>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600 space-y-1">
                  <p className="font-medium text-slate-800">Merchant Integration Security Note</p>
                  <p>
                    Browser redirects never serve as proof of payment. Merchant backends must verify final settlement status via{' '}
                    <code className="font-mono text-slate-900">GET /v1/payments/{payment.id}/status</code> or signed webhooks.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    onClick={() => onNavigate('/merchant')}
                    className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors"
                  >
                    Return to Merchant Portal
                  </button>
                  <a
                    href={payment.status === 'succeeded' ? payment.returnUrl : payment.cancelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    Open Merchant Return URL
                  </a>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                  <div className="border border-slate-200 rounded-lg p-4 bg-white flex flex-col items-center justify-center">
                    {provider.qrSvg ? (
                      <div
                        className="w-48 h-48 flex items-center justify-center"
                        dangerouslySetInnerHTML={{ __html: provider.qrSvg }}
                      />
                    ) : (
                      <div className="w-48 h-48 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                        QR Payload Unavailable
                      </div>
                    )}
                    <p className="text-[11px] font-mono text-slate-500 text-center mt-2">
                      TEST SIMULATION PAYLOAD
                    </p>
                  </div>

                  <div className="space-y-3 text-xs text-slate-600">
                    <div className="flex items-center gap-2 text-slate-900 font-medium">
                      <ShieldCheck className="w-4 h-4 text-emerald-700" />
                      <span>Server-Verified Provider Flow</span>
                    </div>
                    <p className="leading-relaxed">
                      In live operation, scanning an acquirer-issued BanglaQR code triggers an authorized PSP/bank transfer and server-to-server inquiry verification.
                    </p>
                    <p className="leading-relaxed">
                      In this sandbox environment, use the verification actions below to simulate an acquirer confirmation or decline.
                    </p>
                    {provider.externalRef ? (
                      <div className="pt-2 border-t border-slate-100">
                        <span className="text-slate-500">External Sandbox Ref: </span>
                        <span className="font-mono text-slate-900">{provider.externalRef}</span>
                      </div>
                    ) : null}
                  </div>
                </div>

                {provider.qrPayload ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] font-medium text-slate-500 mb-1">
                      EMVCo Sandbox TLV String (Test Only)
                    </div>
                    <div className="font-mono text-[11px] text-slate-700 break-all">
                      {provider.qrPayload}
                    </div>
                  </div>
                ) : null}

                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3">
                  <button
                    disabled={submitting}
                    onClick={() => handleConfirm('approve')}
                    className="px-4 py-2.5 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {submitting ? 'Verifying...' : 'Simulate Payment Confirmation'}
                  </button>
                  <button
                    disabled={submitting}
                    onClick={() => handleConfirm('fail')}
                    className="px-4 py-2.5 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    Simulate Decline
                  </button>
                  <button
                    disabled={submitting}
                    onClick={handleCancel}
                    className="px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    Cancel Session
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
