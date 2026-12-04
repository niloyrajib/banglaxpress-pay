import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Copy,
  Check,
  ExternalLink,
  Globe,
  KeyRound,
  LayoutDashboard,
  Layers,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Webhook,
  BarChart3,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { DashboardBootstrapResponse } from '../types/gateway.ts';
import { StatusText } from './StatusText.tsx';
import { DeveloperDocsView } from './DeveloperDocsView.tsx';

type MerchantTab =
  | 'overview'
  | 'credentials'
  | 'websites'
  | 'payments'
  | 'transactions'
  | 'methods'
  | 'webhooks'
  | 'refunds'
  | 'reports'
  | 'docs';

export function MerchantDashboardView({
  onNavigate,
}: {
  onNavigate: (path: string) => void;
}) {
  const { firebaseUser, getFreshToken, signInWithGoogle } = useAuth();
  const [data, setData] = useState<DashboardBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<MerchantTab>('overview');
  const [envMode, setEnvMode] = useState<'test' | 'live'>('test');
  const [oneTimeSecret, setOneTimeSecret] = useState<{ label: string; value: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [newKeyName, setNewKeyName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newSiteReturnUrl, setNewSiteReturnUrl] = useState('');
  const [newSiteCancelUrl, setNewSiteCancelUrl] = useState('');
  const [newSiteApiKeyId, setNewSiteApiKeyId] = useState('');
  const [newWebhookUrl, setNewWebhookUrl] = useState('');
  const [orderAmount, setOrderAmount] = useState('1250.00');
  const [orderRef, setOrderRef] = useState(`ORD-${Date.now().toString().slice(-6)}`);
  const [paymentMethod, setPaymentMethod] = useState('bkash');
  const [customerName, setCustomerName] = useState('Nadia Sultana');
  const [customerEmail, setCustomerEmail] = useState('nadia@banglaxpress.store');
  const [refundTargetId, setRefundTargetId] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('Customer requested cancellation');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const fetchBootstrap = useCallback(async () => {
    const token = await getFreshToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/dashboard/bootstrap', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Failed to load merchant dashboard.');
      } else {
        setData(json);
        if (json.initialTestKey) {
          setOneTimeSecret({
            label: 'Initial Sandbox Secret Key (shown once)',
            value: json.initialTestKey,
          });
        }
      }
    } catch {
      setError('Unable to reach BanglaXpress PAY API.');
    } finally {
      setLoading(false);
    }
  }, [getFreshToken]);

  useEffect(() => {
    if (firebaseUser) {
      fetchBootstrap();
    } else {
      setLoading(false);
    }
  }, [firebaseUser, fetchBootstrap]);

  const authedFetch = async (url: string, init: RequestInit = {}) => {
    const token = await getFreshToken();
    if (!token) throw new Error('Session expired.');
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json;
  };

  const filteredPayments = useMemo(
    () => (data?.payments || []).filter((p) => p.environment === envMode),
    [data, envMode]
  );

  const filteredKeys = useMemo(
    () => (data?.apiKeys || []).filter((k) => k.environment === envMode),
    [data, envMode]
  );

  const filteredSites = useMemo(
    () => (data?.sites || []).filter((s) => s.environment === envMode),
    [data, envMode]
  );

  const filteredWebhooks = useMemo(
    () => (data?.webhookEndpoints || []).filter((w) => w.environment === envMode),
    [data, envMode]
  );

  const stats = useMemo(() => {
    const succeeded = filteredPayments.filter(
      (p) => p.status === 'succeeded' || p.status === 'refunded' || p.status === 'partially_refunded'
    );
    const pendingVerify = filteredPayments.filter((p) =>
      ['submitted', 'verifying', 'under_review'].includes(p.status)
    );
    const totalVolume = succeeded.reduce((acc, p) => acc + Number(p.amountDecimal || 0), 0);
    const totalRefunded = (data?.refunds || [])
      .filter((r) => r.environment === envMode && r.status === 'succeeded')
      .reduce((acc, r) => acc + Number(r.amountDecimal || 0), 0);
    return {
      totalPayments: filteredPayments.length,
      succeededCount: succeeded.length,
      pendingVerifyCount: pendingVerify.length,
      volumeBdt: totalVolume.toFixed(2),
      refundedBdt: totalRefunded.toFixed(2),
    };
  }, [filteredPayments, data, envMode]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setActionNotice(null);
    try {
      const json = await authedFetch('/api/dashboard/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          environment: envMode,
          name: newKeyName.trim() || `${envMode.toUpperCase()} API Key`,
        }),
      });
      setOneTimeSecret({
        label: `New ${envMode.toUpperCase()} Secret Key (copy now — never shown again)`,
        value: json.oneTimeSecret,
      });
      setNewKeyName('');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create API key.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRotateKey = async (id: string) => {
    setActionBusy(true);
    try {
      const json = await authedFetch(`/api/dashboard/api-keys/${id}/rotate`, { method: 'POST' });
      setOneTimeSecret({
        label: 'Rotated Secret Key (previous key revoked immediately)',
        value: json.oneTimeSecret,
      });
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to rotate key.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    setActionBusy(true);
    try {
      await authedFetch(`/api/dashboard/api-keys/${id}/revoke`, { method: 'POST' });
      setActionNotice('API key revoked.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    setActionBusy(true);
    setError(null);
    try {
      await authedFetch('/api/dashboard/sites', {
        method: 'POST',
        body: JSON.stringify({
          domain: newDomain.trim(),
          environment: envMode,
          returnUrl: newSiteReturnUrl.trim() || undefined,
          cancelUrl: newSiteCancelUrl.trim() || undefined,
          apiKeyId: newSiteApiKeyId || undefined,
        }),
      });
      setNewDomain('');
      setNewSiteReturnUrl('');
      setNewSiteCancelUrl('');
      setNewSiteApiKeyId('');
      setActionNotice('Authorized domain registered with DNS verification token.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add domain.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleSite = async (id: string, currentlyEnabled: boolean) => {
    setActionBusy(true);
    try {
      await authedFetch(`/api/dashboard/sites/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled: !currentlyEnabled }),
      });
      setActionNotice(`Website ${currentlyEnabled ? 'disabled' : 'enabled'}.`);
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update website.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleVerifySite = async (id: string) => {
    setActionBusy(true);
    try {
      await authedFetch(`/api/dashboard/sites/${id}/verify`, { method: 'POST' });
      setActionNotice('Domain marked verified.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to verify domain.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteSite = async (id: string) => {
    setActionBusy(true);
    try {
      await authedFetch(`/api/dashboard/sites/${id}`, { method: 'DELETE' });
      await fetchBootstrap();
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setError(null);
    try {
      const json = await authedFetch('/api/dashboard/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url: newWebhookUrl.trim(), environment: envMode }),
      });
      setOneTimeSecret({
        label: 'Webhook Signing Secret (HMAC-SHA256)',
        value: json.oneTimeSigningSecret,
      });
      setNewWebhookUrl('');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to register webhook.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    setActionBusy(true);
    setError(null);
    try {
      await authedFetch(`/api/dashboard/webhooks/deliveries/${deliveryId}/retry`, { method: 'POST' });
      setActionNotice('Webhook delivery retried.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Webhook retry failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRotateWebhookSecret = async (endpointId: string) => {
    setActionBusy(true);
    setError(null);
    try {
      const json = await authedFetch(`/api/dashboard/webhooks/${endpointId}/rotate-secret`, {
        method: 'POST',
      });
      setOneTimeSecret({
        label: 'Rotated Webhook Signing Secret (update your server env now)',
        value: json.oneTimeSigningSecret,
      });
      setActionNotice('Webhook signing secret rotated.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to rotate webhook secret.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateSandboxPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const origin = window.location.origin;
      const json = await authedFetch('/api/dashboard/payments/sandbox', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(orderAmount),
          currency: 'BDT',
          merchantOrderRef: orderRef.trim(),
          paymentMethod,
          originDomain: filteredSites[0]?.domain || 'localhost',
          returnUrl: `${origin}/merchant`,
          cancelUrl: `${origin}/merchant`,
          description: `Sandbox checkout (${paymentMethod}) for ${orderRef}`,
          customer: {
            name: customerName.trim(),
            email: customerEmail.trim(),
          },
        }),
      });
      setOrderRef(`ORD-${Date.now().toString().slice(-6)}`);
      await fetchBootstrap();
      if (json.checkoutSessionToken) {
        onNavigate(`/checkout/${json.checkoutSessionToken}`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create sandbox payment.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequestRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTargetId) return;
    setActionBusy(true);
    setError(null);
    try {
      await authedFetch(`/api/dashboard/payments/${refundTargetId}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          amount: refundAmount.trim() ? Number(refundAmount) : undefined,
          reason: refundReason.trim() || 'Merchant requested refund',
        }),
      });
      setRefundTargetId('');
      setRefundAmount('');
      setActionNotice('Refund request recorded and ledger updated.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Refund failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunReconciliation = async () => {
    setActionBusy(true);
    try {
      await authedFetch('/api/dashboard/reconciliation/run', { method: 'POST' });
      setActionNotice('Reconciliation completed.');
      await fetchBootstrap();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Reconciliation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto my-20 bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <h1 className="text-xl font-semibold text-slate-900">Sign in to Merchant Portal</h1>
        <p className="text-sm text-slate-600">
          Authenticate with your Google account to manage your BanglaXpress PAY merchant credentials, domains, webhooks, and payment channels.
        </p>
        <button
          onClick={signInWithGoogle}
          className="px-5 py-2.5 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors"
        >
          Continue with Google
        </button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="max-w-6xl mx-auto p-8 space-y-4">
        <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: MerchantTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'credentials', label: 'API Credentials', icon: KeyRound },
    { id: 'websites', label: 'Website Domains', icon: Globe },
    { id: 'payments', label: 'Payments & Checkout', icon: QrCode },
    { id: 'transactions', label: 'Transaction Ledger', icon: Layers },
    { id: 'methods', label: 'Payment Channels', icon: Activity },
    { id: 'webhooks', label: 'Webhooks', icon: Webhook },
    { id: 'refunds', label: 'Refund Requests', icon: RotateCcw },
    { id: 'reports', label: 'Reports & Recon', icon: BarChart3 },
    { id: 'docs', label: 'Developer Docs', icon: BookOpen },
  ];

  const refundablePayments = (data?.payments || []).filter(
    (p) => p.status === 'succeeded' || p.status === 'partially_refunded'
  );
  const enabledMethods = (data?.paymentMethodConfigs || []).filter((m) => m.isEnabled);

  return (
    <div className="min-h-[calc(100vh-65px)] flex bg-slate-50">
      <aside className="w-64 bg-white border-r border-slate-200 shrink-0 hidden lg:flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="px-2 pt-1">
            <div className="text-xs text-slate-500">Merchant Workspace</div>
            <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
              {data?.merchant.businessName}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
              {data?.merchant.id}
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-2 py-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Non-Custodial Gateway</div>
          <div>Sandbox: Operational</div>
          <div>
            Live: {data?.merchant.liveProcessingEnabled ? 'Enabled' : 'Pending Approval'}
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 p-6 lg:p-8 max-w-[1200px]">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-200 mb-6">
          <div>
            <div className="text-xs text-slate-500">
              Merchant Portal / {navItems.find((n) => n.id === activeTab)?.label}
            </div>
            <h1 className="text-2xl font-semibold text-slate-900 mt-0.5">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              <button
                onClick={() => setEnvMode('test')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  envMode === 'test' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Test Mode
              </button>
              <button
                onClick={() => setEnvMode('live')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  envMode === 'live' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Live Mode
              </button>
            </div>
            <button
              onClick={() => setActiveTab('payments')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Sandbox Payment</span>
            </button>
          </div>
        </div>

        <div className="lg:hidden mb-6 overflow-x-auto flex gap-1 pb-2">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === item.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {envMode === 'live' && !data?.merchant.liveProcessingEnabled ? (
          <div className="mb-6 bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3">
            <ShieldAlert className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900 leading-relaxed">
              <strong className="font-semibold">Live Processing Restricted:</strong> Live payments require an approved merchant status and configured live receiving accounts enabled by the platform administrator.
            </div>
          </div>
        ) : null}

        {oneTimeSecret ? (
          <div className="mb-6 bg-slate-900 text-slate-100 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-medium text-emerald-400">{oneTimeSecret.label}</div>
              <div className="font-mono text-xs break-all select-all">{oneTimeSecret.value}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(oneTimeSecret.value);
                  setCopiedSecret(true);
                  setTimeout(() => setCopiedSecret(false), 1800);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-md"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSecret ? 'Copied' : 'Copy Secret'}</span>
              </button>
              <button
                onClick={() => setOneTimeSecret(null)}
                className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        ) : null}

        {actionNotice ? (
          <div className="mb-6 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-900">
            {actionNotice}
          </div>
        ) : null}

        {/* OVERVIEW */}
        {activeTab === 'overview' && data ? (
          <div className="space-y-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Revenue ({envMode})</div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  BDT {stats.volumeBdt}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Total Payment Intents</div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {stats.totalPayments}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Awaiting Verification</div>
                <div className="text-2xl font-bold text-blue-700 font-mono tabular-nums mt-2">
                  {stats.pendingVerifyCount}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Captures</div>
                <div className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-2">
                  {stats.succeededCount}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Recent Payments</h2>
                <button
                  onClick={() => setActiveTab('payments')}
                  className="text-xs font-medium text-emerald-700 hover:underline"
                >
                  View all
                </button>
              </div>
              {filteredPayments.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <p className="text-sm text-slate-600">
                    No {envMode} payments recorded yet. Create your first sandbox payment to test hosted checkout and TrxID verification.
                  </p>
                  <button
                    onClick={() => setActiveTab('payments')}
                    className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                  >
                    Create First Sandbox Payment
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="px-6 py-3 font-medium">Order Ref</th>
                        <th className="px-6 py-3 font-medium">Channel</th>
                        <th className="px-6 py-3 font-medium">TrxID</th>
                        <th className="px-6 py-3 font-medium text-right">Amount</th>
                        <th className="px-6 py-3 font-medium">Status</th>
                        <th className="px-6 py-3 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPayments.slice(0, 8).map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3 font-mono text-slate-900">{p.merchantOrderRef}</td>
                          <td className="px-6 py-3 uppercase text-slate-700">{p.paymentMethod}</td>
                          <td className="px-6 py-3 font-mono text-slate-600">{p.submittedTrxId || '—'}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right text-slate-900 font-medium">
                            {p.currency} {p.amountDecimal}
                          </td>
                          <td className="px-6 py-3">
                            <StatusText status={p.status} simulated={p.isSimulated} />
                          </td>
                          <td className="px-6 py-3 text-right">
                            {p.checkoutToken ? (
                              <button
                                onClick={() => onNavigate(`/checkout/${p.checkoutToken}`)}
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                              >
                                <span>Checkout</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* API CREDENTIALS */}
        {activeTab === 'credentials' ? (
          <div className="space-y-6">
            <form
              onSubmit={handleCreateKey}
              className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-end gap-4"
            >
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  New {envMode.toUpperCase()} API Key Label
                </label>
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="e.g. Production Storefront Server"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
              <button
                disabled={actionBusy}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
              >
                Generate {envMode === 'live' ? 'Live' : 'Test'} Key
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  {envMode === 'live' ? 'Live' : 'Test'} API Keys (SHA-256 Hashed at Rest)
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Name</th>
                      <th className="px-6 py-3 font-medium">Masked Secret</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium">Last Used</th>
                      <th className="px-6 py-3 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredKeys.map((k) => (
                      <tr key={k.id}>
                        <td className="px-6 py-3 font-medium text-slate-900">{k.name}</td>
                        <td className="px-6 py-3 font-mono text-slate-700">
                          {k.keyPrefix}••••••••{k.keyHint}
                        </td>
                        <td className="px-6 py-3">
                          <StatusText status={k.status} />
                        </td>
                        <td className="px-6 py-3 font-mono text-slate-500 tabular-nums">
                          {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          {k.status === 'active' ? (
                            <>
                              <button
                                onClick={() => handleRotateKey(k.id)}
                                className="text-slate-700 hover:text-slate-900 font-medium"
                              >
                                Rotate
                              </button>
                              <button
                                onClick={() => handleRevokeKey(k.id)}
                                className="text-red-700 hover:text-red-800 font-medium"
                              >
                                Revoke
                              </button>
                            </>
                          ) : (
                            <span className="text-slate-400">Revoked</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* WEBSITES */}
        {activeTab === 'websites' ? (
          <div className="space-y-6">
            <form
              onSubmit={handleAddSite}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Register Storefront / Website ({envMode} mode)
                </h2>
                <a
                  href="/api/downloads/woocommerce-plugin.zip"
                  className="text-xs font-medium text-emerald-700 hover:underline"
                >
                  Download WooCommerce Plugin (.zip)
                </a>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Domain Hostname *</label>
                  <input
                    type="text"
                    required
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="shop.banglaxpress.store"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Return URL</label>
                  <input
                    type="url"
                    value={newSiteReturnUrl}
                    onChange={(e) => setNewSiteReturnUrl(e.target.value)}
                    placeholder="https://shop.banglaxpress.store/thank-you"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Cancel URL</label>
                  <input
                    type="url"
                    value={newSiteCancelUrl}
                    onChange={(e) => setNewSiteCancelUrl(e.target.value)}
                    placeholder="https://shop.banglaxpress.store/checkout"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned API Key</label>
                  <select
                    value={newSiteApiKeyId}
                    onChange={(e) => setNewSiteApiKeyId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Any {envMode} key</option>
                    {filteredKeys.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name} (••••{k.keyHint})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  disabled={actionBusy}
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                >
                  Add Website Domain
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Registered Websites & Verification Tokens</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {filteredSites.length === 0 ? (
                  <div className="p-8 text-xs text-slate-500 text-center">
                    No domains registered for {envMode} mode.
                  </div>
                ) : (
                  filteredSites.map((s) => {
                    const sitePayments = filteredPayments.filter((p) => p.originDomain === s.domain);
                    const siteVol = sitePayments
                      .filter((p) => p.status === 'succeeded')
                      .reduce((acc, p) => acc + Number(p.amountDecimal || 0), 0);
                    return (
                      <div key={s.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">{s.domain}</span>
                            <StatusText status={s.isVerified ? 'verified' : 'pending'} />
                            <span className="text-slate-300">·</span>
                            <StatusText status={s.isEnabled !== false ? 'enabled' : 'disabled'} />
                            <span className="text-slate-300">·</span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {sitePayments.length} tx / BDT {siteVol.toFixed(2)} verified
                            </span>
                          </div>
                          {s.verificationToken ? (
                            <div className="font-mono text-[11px] text-slate-500">
                              DNS TXT: {s.verificationToken}
                            </div>
                          ) : null}
                          {s.returnUrl || s.cancelUrl ? (
                            <div className="text-[11px] text-slate-500 truncate max-w-2xl">
                              Return: {s.returnUrl || '—'} · Cancel: {s.cancelUrl || '—'}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {!s.isVerified ? (
                            <button
                              disabled={actionBusy}
                              onClick={() => handleVerifySite(s.id)}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              Verify Domain
                            </button>
                          ) : null}
                          <button
                            disabled={actionBusy}
                            onClick={() => handleToggleSite(s.id, s.isEnabled !== false)}
                            className="text-slate-700 hover:underline font-medium"
                          >
                            {s.isEnabled !== false ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            disabled={actionBusy}
                            onClick={() => handleDeleteSite(s.id)}
                            className="text-red-700 hover:underline font-medium"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* PAYMENTS & CHECKOUT */}
        {activeTab === 'payments' ? (
          <div className="space-y-6">
            <form
              onSubmit={handleCreateSandboxPayment}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Create Sandbox Payment Intent
                  </h2>
                  <p className="text-xs text-slate-500">
                    Assigns an eligible receiving account and opens hosted checkout for TrxID submission.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {enabledMethods.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount (BDT)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={orderAmount}
                    onChange={(e) => setOrderAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Order Reference</label>
                  <input
                    type="text"
                    value={orderRef}
                    onChange={(e) => setOrderRef(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name</label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Customer Email</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  disabled={actionBusy}
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                >
                  {actionBusy ? 'Initializing...' : 'Create & Open Hosted Checkout'}
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">All {envMode} Payments</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium">Order Ref</th>
                      <th className="px-6 py-3 font-medium">Method</th>
                      <th className="px-6 py-3 font-medium">Receiving Acc</th>
                      <th className="px-6 py-3 font-medium">TrxID</th>
                      <th className="px-6 py-3 font-medium text-right">Amount</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Checkout</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-6 py-3 font-mono text-slate-900">{p.id}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">{p.merchantOrderRef}</td>
                        <td className="px-6 py-3 text-slate-700 uppercase">{p.paymentMethod}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">{p.receivingAccountId || '—'}</td>
                        <td className="px-6 py-3 font-mono text-slate-700">{p.submittedTrxId || '—'}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right font-medium text-slate-900">
                          {p.currency} {p.amountDecimal}
                        </td>
                        <td className="px-6 py-3">
                          <StatusText status={p.status} simulated={p.isSimulated} />
                        </td>
                        <td className="px-6 py-3 text-right">
                          {p.checkoutToken ? (
                            <button
                              onClick={() => onNavigate(`/checkout/${p.checkoutToken}`)}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              Open Session
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* TRANSACTIONS LEDGER */}
        {activeTab === 'transactions' && data ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                Immutable Financial Event Ledger
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Event ID</th>
                    <th className="px-6 py-3 font-medium">Payment ID</th>
                    <th className="px-6 py-3 font-medium">Type</th>
                    <th className="px-6 py-3 font-medium text-right">Amount</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="px-6 py-3 font-mono text-slate-700">{t.id}</td>
                      <td className="px-6 py-3 font-mono text-slate-900">{t.paymentId}</td>
                      <td className="px-6 py-3 font-mono text-slate-700">{t.type}</td>
                      <td className="px-6 py-3 font-mono tabular-nums text-right">
                        {t.currency} {t.amountDecimal}
                      </td>
                      <td className="px-6 py-3">
                        <StatusText status={t.status} />
                      </td>
                      <td className="px-6 py-3 text-slate-600">{t.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* PAYMENT CHANNELS & BANGLAQR CONTRACT */}
        {activeTab === 'methods' && data ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Supported Payment Channels & Verification Modes
                </h2>
              </div>
              <div className="divide-y divide-slate-100">
                {data.paymentMethodConfigs.map((m) => (
                  <div key={m.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {m.displayName} <span className="font-mono text-slate-500">({m.code})</span>
                      </div>
                      <div className="text-slate-500 mt-0.5 max-w-2xl">{m.defaultInstructions}</div>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="text-slate-600">
                        {m.automaticVerificationAvailable ? 'Auto API' : 'Manual / Callback Ready'}
                      </span>
                      <StatusText status={m.isEnabled ? 'enabled' : 'disabled'} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {data.banglaQrContract.standard}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">{data.banglaQrContract.sandboxPolicy}</p>
                </div>
                <StatusText status="sandbox_only" />
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-800">
                  Authorized Acquiring Institution Requirements (Before Live BanglaQR API)
                </h3>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {data.banglaQrContract.acquiringRequirements.map((req) => (
                    <div key={req.key} className="p-4 flex items-start justify-between gap-4 text-xs">
                      <div>
                        <div className="font-medium text-slate-900">{req.label}</div>
                        <div className="text-slate-500 mt-0.5">{req.description}</div>
                      </div>
                      <span className="font-mono text-amber-700 whitespace-nowrap shrink-0">
                        Required for Live
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* WEBHOOKS */}
        {activeTab === 'webhooks' && data ? (
          <div className="space-y-6">
            <form
              onSubmit={handleCreateWebhook}
              className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-end gap-4"
            >
              <div className="flex-1 min-w-[260px]">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Webhook Endpoint URL ({envMode} mode)
                </label>
                <input
                  type="url"
                  required
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  placeholder="https://merchant.example.com/webhooks/banglaxpress"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                disabled={actionBusy}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                Register Endpoint
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Configured Endpoints</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {filteredWebhooks.length === 0 ? (
                  <div className="p-8 text-xs text-slate-500 text-center">
                    No webhook endpoints configured for {envMode}.
                  </div>
                ) : (
                  filteredWebhooks.map((ep) => (
                    <div key={ep.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900">{ep.url}</div>
                        <div className="text-slate-500 mt-0.5">
                          Secret hint: ••••{ep.signingSecretHint} · Events: {ep.events.join(', ')}
                          {ep.rotatedAt ? ` · Rotated ${new Date(ep.rotatedAt).toLocaleDateString()}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <button
                          disabled={actionBusy}
                          onClick={() => handleRotateWebhookSecret(ep.id)}
                          className="text-slate-700 hover:underline font-medium"
                        >
                          Rotate Secret
                        </button>
                        <button
                          disabled={actionBusy}
                          onClick={async () => {
                            await authedFetch(`/api/dashboard/webhooks/${ep.id}`, { method: 'DELETE' });
                            await fetchBootstrap();
                          }}
                          className="text-red-700 hover:underline font-medium"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Recent Delivery Attempts</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Delivery ID</th>
                      <th className="px-6 py-3 font-medium">Attempt</th>
                      <th className="px-6 py-3 font-medium">HTTP Status</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium">Response Snippet</th>
                      <th className="px-6 py-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.webhookDeliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="px-6 py-3 font-mono">{d.id}</td>
                        <td className="px-6 py-3 font-mono tabular-nums">#{d.attemptNumber}</td>
                        <td className="px-6 py-3 font-mono tabular-nums">{d.httpStatus ?? '—'}</td>
                        <td className="px-6 py-3">
                          <StatusText status={d.deliveryStatus} />
                        </td>
                        <td className="px-6 py-3 text-slate-600 truncate max-w-xs">
                          {d.responseBodySnippet || '—'}
                        </td>
                        <td className="px-6 py-3 text-right">
                          {d.deliveryStatus === 'failed' ? (
                            <button
                              disabled={actionBusy}
                              onClick={() => handleRetryDelivery(d.id)}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              Retry
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* REFUNDS */}
        {activeTab === 'refunds' && data ? (
          <div className="space-y-6">
            <form
              onSubmit={handleRequestRefund}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">Issue Payment Refund</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Succeeded Payment
                  </label>
                  <select
                    value={refundTargetId}
                    onChange={(e) => setRefundTargetId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select payment...</option>
                    {refundablePayments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.merchantOrderRef} — {p.currency} {p.amountDecimal} (Refunded: {p.refundedDecimal})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Amount (optional partial)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                    placeholder="Full remaining"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                  <input
                    type="text"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <button
                disabled={actionBusy || refundablePayments.length === 0}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                Process Refund
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Refund History</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Refund ID</th>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium text-right">Amount</th>
                      <th className="px-6 py-3 font-medium">Reason</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.refunds.map((r) => (
                      <tr key={r.id}>
                        <td className="px-6 py-3 font-mono">{r.id}</td>
                        <td className="px-6 py-3 font-mono">{r.paymentId}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          {r.currency} {r.amountDecimal}
                        </td>
                        <td className="px-6 py-3 text-slate-600">{r.reason}</td>
                        <td className="px-6 py-3">
                          <StatusText status={r.status} simulated={r.isSimulated} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* REPORTS & RECONCILIATION */}
        {activeTab === 'reports' && data ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Ledger & Verification Evidence Reconciliation
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compares settled payment records against verification evidence across all channels.
                </p>
              </div>
              <button
                disabled={actionBusy}
                onClick={handleRunReconciliation}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Run Reconciliation</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Record ID</th>
                      <th className="px-6 py-3 font-medium">Channel</th>
                      <th className="px-6 py-3 font-medium text-right">Internal Total</th>
                      <th className="px-6 py-3 font-medium text-right">Verified Total</th>
                      <th className="px-6 py-3 font-medium text-right">Discrepancy</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.reconciliations.map((rec) => (
                      <tr key={rec.id}>
                        <td className="px-6 py-3 font-mono">{rec.id}</td>
                        <td className="px-6 py-3 uppercase">{rec.providerCode}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          BDT {rec.internalTotalDecimal}
                        </td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          BDT {rec.providerTotalDecimal}
                        </td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          BDT {rec.discrepancyDecimal}
                        </td>
                        <td className="px-6 py-3">
                          <StatusText status={rec.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* DEVELOPER DOCS */}
        {activeTab === 'docs' ? <DeveloperDocsView /> : null}
      </div>
    </div>
  );
}
