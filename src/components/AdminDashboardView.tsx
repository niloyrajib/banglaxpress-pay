import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ApiKeySummary,
  AuditLogItem,
  BanglaQRContractInfo,
  MerchantAccount,
  PaymentRecord,
  ProviderRecord,
  ReconciliationItem,
  RefundRecord,
} from '../types/gateway.ts';
import { StatusText } from './StatusText.tsx';

interface AdminOverviewData {
  merchants: MerchantAccount[];
  apiKeys: ApiKeySummary[];
  providers: ProviderRecord[];
  banglaQrContract: BanglaQRContractInfo;
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  auditLogs: AuditLogItem[];
  reconciliations: ReconciliationItem[];
  systemHealth: {
    databaseConnected: boolean;
    databaseQueryMs: number;
    registeredAdapters: Array<{ code: string; displayName: string; category: string }>;
    checkedAt: string;
  };
}

type AdminTab = 'merchants' | 'keys' | 'providers' | 'transactions' | 'reconciliation' | 'audits';

export function AdminDashboardView() {
  const { firebaseUser, getFreshToken, signInWithGoogle } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('merchants');
  const [acquiringInst, setAcquiringInst] = useState('');
  const [acquirerMid, setAcquirerMid] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const loadAdmin = useCallback(async () => {
    const token = await getFreshToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Administrator access required.');
      } else {
        setData(json);
      }
    } catch {
      setError('Failed to connect to admin service.');
    } finally {
      setLoading(false);
    }
  }, [getFreshToken]);

  useEffect(() => {
    if (firebaseUser) {
      loadAdmin();
    } else {
      setLoading(false);
    }
  }, [firebaseUser, loadAdmin]);

  const adminFetch = async (url: string, init: RequestInit = {}) => {
    const token = await getFreshToken();
    if (!token) throw new Error('Unauthorized');
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Admin request failed');
    return json;
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto my-20 bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <Lock className="w-8 h-8 text-slate-700 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-900">Platform Administrator Console</h1>
        <p className="text-sm text-slate-600">
          Sign in with an authorized platform administrator account to manage merchants, provider adapters, verification, and audit trails.
        </p>
        <button
          onClick={signInWithGoogle}
          className="px-5 py-2.5 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="max-w-6xl mx-auto p-8 space-y-4">
        <div className="h-8 w-56 bg-slate-200 rounded animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="max-w-xl mx-auto my-20 bg-white border border-slate-200 rounded-xl p-8 space-y-3">
        <h1 className="text-lg font-semibold text-red-700">Administrator Access Restricted</h1>
        <p className="text-sm text-slate-600">{error}</p>
      </div>
    );
  }

  if (!data) return null;

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof Building2 }> = [
    { id: 'merchants', label: 'Merchants', icon: Building2 },
    { id: 'keys', label: 'API Keys', icon: KeyRound },
    { id: 'providers', label: 'Providers & BanglaQR', icon: ShieldCheck },
    { id: 'transactions', label: 'Transactions & Verify', icon: Layers },
    { id: 'reconciliation', label: 'Recon & Refunds', icon: RefreshCw },
    { id: 'audits', label: 'Audit Logs & Health', icon: Activity },
  ];

  return (
    <div className="min-h-[calc(100vh-65px)] flex bg-slate-50">
      <aside className="w-64 bg-slate-900 text-slate-100 shrink-0 hidden lg:flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="px-2 pt-1">
            <div className="text-xs text-slate-400">Platform Governance</div>
            <div className="text-sm font-semibold text-white mt-0.5">BanglaXpress Admin</div>
          </div>
          <nav className="space-y-1">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active ? 'bg-emerald-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
        <div className="px-2 py-3 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <div>PostgreSQL: {data.systemHealth.databaseConnected ? 'Connected' : 'Down'}</div>
          <div className="font-mono tabular-nums">Query: {data.systemHealth.databaseQueryMs}ms</div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 p-6 lg:p-8 max-w-[1200px] space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <div className="text-xs text-slate-500">Admin Console / {tabs.find((t) => t.id === activeTab)?.label}</div>
            <h1 className="text-2xl font-semibold text-slate-900 mt-0.5">
              {tabs.find((t) => t.id === activeTab)?.label}
            </h1>
          </div>
          <button
            onClick={loadAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Data</span>
          </button>
        </div>

        <div className="lg:hidden flex gap-1 overflow-x-auto pb-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {notice ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-900">
            {notice}
          </div>
        ) : null}

        {/* MERCHANTS */}
        {activeTab === 'merchants' ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Merchant ID</th>
                    <th className="px-6 py-3 font-medium">Business</th>
                    <th className="px-6 py-3 font-medium">Email</th>
                    <th className="px-6 py-3 font-medium">Account Status</th>
                    <th className="px-6 py-3 font-medium">Live Mode</th>
                    <th className="px-6 py-3 font-medium text-right">Governance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.merchants.map((m) => (
                    <tr key={m.id}>
                      <td className="px-6 py-3 font-mono">{m.id}</td>
                      <td className="px-6 py-3 font-medium text-slate-900">{m.businessName}</td>
                      <td className="px-6 py-3 text-slate-600">{m.contactEmail}</td>
                      <td className="px-6 py-3">
                        <StatusText status={m.status} />
                      </td>
                      <td className="px-6 py-3 text-slate-600">
                        {m.liveProcessingEnabled ? 'Enabled' : 'Sandbox Only'}
                      </td>
                      <td className="px-6 py-3 text-right space-x-3">
                        <button
                          onClick={async () => {
                            await adminFetch(`/api/admin/merchants/${m.id}/status`, {
                              method: 'POST',
                              body: JSON.stringify({ status: 'active' }),
                            });
                            setNotice(`Merchant ${m.businessName} approved.`);
                            await loadAdmin();
                          }}
                          className="text-emerald-700 hover:underline font-medium"
                        >
                          Approve
                        </button>
                        <button
                          onClick={async () => {
                            await adminFetch(`/api/admin/merchants/${m.id}/status`, {
                              method: 'POST',
                              body: JSON.stringify({ status: 'suspended' }),
                            });
                            setNotice(`Merchant ${m.businessName} suspended.`);
                            await loadAdmin();
                          }}
                          className="text-red-700 hover:underline font-medium"
                        >
                          Suspend
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* API KEYS */}
        {activeTab === 'keys' ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Key ID</th>
                    <th className="px-6 py-3 font-medium">Merchant</th>
                    <th className="px-6 py-3 font-medium">Environment</th>
                    <th className="px-6 py-3 font-medium">Hint</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.apiKeys.map((k) => (
                    <tr key={k.id}>
                      <td className="px-6 py-3 font-mono">{k.id}</td>
                      <td className="px-6 py-3 font-mono text-slate-600">{k.merchantId}</td>
                      <td className="px-6 py-3 uppercase">{k.environment}</td>
                      <td className="px-6 py-3 font-mono">
                        {k.keyPrefix}••••{k.keyHint}
                      </td>
                      <td className="px-6 py-3">
                        <StatusText status={k.status} />
                      </td>
                      <td className="px-6 py-3 text-right">
                        {k.status === 'active' ? (
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/api-keys/${k.id}/revoke`, {
                                method: 'POST',
                              });
                              setNotice(`Key ${k.id} revoked.`);
                              await loadAdmin();
                            }}
                            className="text-red-700 hover:underline font-medium"
                          >
                            Revoke
                          </button>
                        ) : (
                          'Revoked'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* PROVIDERS & BANGLAQR */}
        {activeTab === 'providers' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Registered Payment Providers</h2>
              <div className="divide-y divide-slate-100">
                {data.providers.map((p) => (
                  <div key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-slate-500 mt-0.5">
                        Code: <span className="font-mono">{p.code}</span> · Sandbox: {p.sandboxSupported ? 'Yes' : 'No'} · Live: {p.liveSupported ? 'Enabled' : 'Disabled'} · Acquirer: {p.acquiringInstitution || 'Pending Onboarding'}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await adminFetch(`/api/admin/providers/${p.code}/toggle`, {
                          method: 'POST',
                          body: JSON.stringify({ isEnabled: !p.isEnabled }),
                        });
                        setNotice(`Provider ${p.code} updated.`);
                        await loadAdmin();
                      }}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {p.isEnabled ? 'Disable Provider' : 'Enable Provider'}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await adminFetch('/api/admin/providers/banglaqr/config', {
                  method: 'POST',
                  body: JSON.stringify({
                    acquiringInstitution: acquiringInst,
                    acquirerMerchantId: acquirerMid,
                    environment: 'test',
                    credentials: { acquirerMerchantId: acquirerMid },
                  }),
                });
                setNotice('Encrypted BanglaQR onboarding metadata saved.');
                await loadAdmin();
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">
                BanglaQR Acquiring Institution Onboarding Configuration (AES-256-GCM Encrypted)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Authorized Acquiring Bank / PSP
                  </label>
                  <input
                    type="text"
                    value={acquiringInst}
                    onChange={(e) => setAcquiringInst(e.target.value)}
                    placeholder="Pending Bangladesh Bank Licensed Acquirer"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Acquirer Merchant ID (MID)
                  </label>
                  <input
                    type="text"
                    value={acquirerMid}
                    onChange={(e) => setAcquirerMid(e.target.value)}
                    placeholder="Acquirer assigned MID"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                Save Encrypted Onboarding Record
              </button>
            </form>
          </div>
        ) : null}

        {/* TRANSACTIONS & INDEPENDENT VERIFICATION */}
        {activeTab === 'transactions' ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Payment ID</th>
                    <th className="px-6 py-3 font-medium">Merchant</th>
                    <th className="px-6 py-3 font-medium">Order Ref</th>
                    <th className="px-6 py-3 font-medium text-right">Amount</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                    <th className="px-6 py-3 font-medium text-right">Verify</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-6 py-3 font-mono">{p.id}</td>
                      <td className="px-6 py-3 font-mono text-slate-600">{p.merchantId}</td>
                      <td className="px-6 py-3 font-mono">{p.merchantOrderRef}</td>
                      <td className="px-6 py-3 font-mono tabular-nums text-right">
                        {p.currency} {p.amountDecimal}
                      </td>
                      <td className="px-6 py-3">
                        <StatusText status={p.status} simulated={p.isSimulated} />
                      </td>
                      <td className="px-6 py-3 text-right">
                        {p.status === 'pending' ? (
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/payments/${p.id}/verify`, {
                                method: 'POST',
                                body: JSON.stringify({ outcome: 'approve' }),
                              });
                              setNotice(`Payment ${p.id} verified via provider adapter.`);
                              await loadAdmin();
                            }}
                            className="text-emerald-700 hover:underline font-medium"
                          >
                            Verify Now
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
        ) : null}

        {/* RECONCILIATION & REFUNDS */}
        {activeTab === 'reconciliation' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Run Platform Reconciliation</h2>
                <p className="text-xs text-slate-500">
                  Compare internal ledger totals against provider transaction verification evidence per merchant.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {data.merchants.map((m) => (
                  <button
                    key={m.id}
                    onClick={async () => {
                      await adminFetch('/api/admin/reconciliation/run', {
                        method: 'POST',
                        body: JSON.stringify({ merchantId: m.id }),
                      });
                      setNotice(`Reconciliation completed for ${m.businessName}.`);
                      await loadAdmin();
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                  >
                    Reconcile {m.businessName}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Platform Refunds</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Refund ID</th>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium text-right">Amount</th>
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

        {/* AUDIT LOGS & SYSTEM HEALTH */}
        {activeTab === 'audits' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Cloud SQL PostgreSQL</div>
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 mt-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Connected ({data.systemHealth.databaseQueryMs}ms)</span>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Active Provider Adapters</div>
                <div className="text-sm font-semibold text-slate-900 mt-2">
                  {data.systemHealth.registeredAdapters.map((a) => a.code).join(', ')}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Last Checked</div>
                <div className="text-sm font-mono text-slate-700 tabular-nums mt-2">
                  {new Date(data.systemHealth.checkedAt).toLocaleTimeString()}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Security & Financial Audit Trail</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Timestamp</th>
                      <th className="px-6 py-3 font-medium">Actor</th>
                      <th className="px-6 py-3 font-medium">Action</th>
                      <th className="px-6 py-3 font-medium">Resource</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.auditLogs.map((a) => (
                      <tr key={a.id}>
                        <td className="px-6 py-3 font-mono text-slate-500 tabular-nums">
                          {new Date(a.createdAt).toLocaleString()}
                        </td>
                        <td className="px-6 py-3 font-mono">{a.actorRole}</td>
                        <td className="px-6 py-3 font-mono text-slate-900">{a.action}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">
                          {a.resourceType}:{a.resourceId}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
