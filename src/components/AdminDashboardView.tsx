import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileSearch,
  Globe,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  Lock,
  Play,
  Printer,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  Upload,
  WalletCards,
  Webhook,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ApiKeySummary,
  ApiRequestLogItem,
  AuditLogItem,
  BackgroundJobRunItem,
  BanglaQRContractInfo,
  ChannelReadinessItem,
  ManualVerificationActionItem,
  MerchantAccount,
  MerchantSite,
  PaymentMethodConfigItem,
  PaymentRecord,
  PaymentSubmissionItem,
  ProviderRecord,
  ReceivingAccountItem,
  ReconciliationItem,
  RefundRecord,
  RoutingRuleItem,
  VerificationAttemptItem,
  VerificationEvidenceItem,
  WebhookDeliveryRecord,
  WebhookEndpointRecord,
  WebhookEventRecord,
} from '../types/gateway.ts';
import { StatusText } from './StatusText.tsx';

interface AdminOverviewData {
  merchants: MerchantAccount[];
  apiKeys: ApiKeySummary[];
  providers: ProviderRecord[];
  paymentMethodConfigs: PaymentMethodConfigItem[];
  receivingAccounts: ReceivingAccountItem[];
  routingRules: RoutingRuleItem[];
  banglaQrContract: BanglaQRContractInfo;
  payments: PaymentRecord[];
  paymentSubmissions: PaymentSubmissionItem[];
  verificationAttempts: VerificationAttemptItem[];
  verificationEvidence: VerificationEvidenceItem[];
  manualVerificationActions: ManualVerificationActionItem[];
  refunds: RefundRecord[];
  auditLogs: AuditLogItem[];
  reconciliations: ReconciliationItem[];
  websites: MerchantSite[];
  webhookEndpoints: WebhookEndpointRecord[];
  webhookEvents: WebhookEventRecord[];
  webhookDeliveries: WebhookDeliveryRecord[];
  apiRequestLogs?: ApiRequestLogItem[];
  backgroundJobRuns?: BackgroundJobRunItem[];
  metrics: {
    totalPaymentRequests: number;
    verifiedPaymentsCount: number;
    pendingSubmissionsCount: number;
    underReviewCount: number;
    failedCount: number;
    verifiedRevenueBdt: string;
    pendingSubmissionBdt: string;
    verificationSuccessRate?: number;
    webhookDeliverySuccessRate?: number;
    receivingAccountUtilizationPct?: number;
    methodDistribution: Array<{ code: string; count: number; verifiedBdt: string }>;
    dailyVolume: Array<{ date: string; verifiedBdt: number; count: number }>;
  };
  systemHealth: {
    databaseConnected: boolean;
    databaseQueryMs: number;
    encryptionKeyConfigured?: boolean;
    officialDomains?: Record<string, string>;
    registeredAdapters: Array<{ code: string; displayName: string; category: string }>;
    channelReadiness?: ChannelReadinessItem[];
    checkedAt: string;
  };
}

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'methods'
  | 'receiving_accounts'
  | 'websites'
  | 'transactions'
  | 'submissions'
  | 'verification_queue'
  | 'manual_verification'
  | 'webhooks'
  | 'reconciliation'
  | 'api_keys'
  | 'audits'
  | 'system_health'
  | 'settings';

const ACCOUNT_TYPES = [
  { value: 'authorized_merchant_account', label: 'Authorized Merchant Account' },
  { value: 'authorized_business_account', label: 'Authorized Business Account' },
  { value: 'bank_account', label: 'Bank Account' },
  { value: 'acquirer_connected_qr', label: 'Acquirer-Connected BanglaQR Account' },
  { value: 'other_permitted', label: 'Other Permitted Account Type' },
];

export function AdminDashboardView() {
  const { firebaseUser, getFreshToken, signInWithGoogle } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');

  // Payment method creation state
  const [newMethodCode, setNewMethodCode] = useState('');
  const [newMethodName, setNewMethodName] = useState('');
  const [newMethodCategory, setNewMethodCategory] = useState('custom');
  const [newMethodInstructions, setNewMethodInstructions] = useState('');

  // Receiving account creation state
  const [rcvMethodCode, setRcvMethodCode] = useState('bkash');
  const [rcvEnv, setRcvEnv] = useState<'test' | 'live'>('test');
  const [rcvType, setRcvType] = useState('authorized_merchant_account');
  const [rcvDisplayName, setRcvDisplayName] = useState('');
  const [rcvNumber, setRcvNumber] = useState('');
  const [rcvInstructions, setRcvInstructions] = useState('');
  const [rcvMinAmount, setRcvMinAmount] = useState('10.00');
  const [rcvMaxAmount, setRcvMaxAmount] = useState('500000.00');
  const [rcvDailyLimit, setRcvDailyLimit] = useState('1000000.00');
  const [rcvPriority, setRcvPriority] = useState('10');
  const [rcvMerchantId, setRcvMerchantId] = useState('');
  const [rcvEligibility, setRcvEligibility] = useState(false);
  const [rcvTerms, setRcvTerms] = useState(false);
  const [rcvQrDataUrl, setRcvQrDataUrl] = useState<string | null>(null);
  const [rcvQrName, setRcvQrName] = useState<string | null>(null);

  // Account history viewer
  const [accountHistory, setAccountHistory] = useState<{
    account: ReceivingAccountItem;
    payments: PaymentRecord[];
    evidence: VerificationEvidenceItem[];
  } | null>(null);

  // Routing rule state
  const [ruleMethod, setRuleMethod] = useState('bkash');
  const [ruleEnv, setRuleEnv] = useState<'test' | 'live'>('test');
  const [ruleStrategy, setRuleStrategy] = useState('priority_lowest_utilization');

  // Transactions filter
  const [txStatusFilter, setTxStatusFilter] = useState('all');

  // Manual verification officer state
  const [selectedVerifyPaymentId, setSelectedVerifyPaymentId] = useState('');
  const [verifyTrxId, setVerifyTrxId] = useState('');
  const [verifyAmount, setVerifyAmount] = useState('');
  const [verifyRcvId, setVerifyRcvId] = useState('');
  const [verifyEvidenceRef, setVerifyEvidenceRef] = useState('');
  const [verifyNotes, setVerifyNotes] = useState('');

  // BanglaQR onboarding state
  const [acquiringInst, setAcquiringInst] = useState('');
  const [acquirerMid, setAcquirerMid] = useState('');

  // Admin website creation state
  const [adminSiteMerchantId, setAdminSiteMerchantId] = useState('');
  const [adminSiteDomain, setAdminSiteDomain] = useState('');
  const [adminSiteEnv, setAdminSiteEnv] = useState<'test' | 'live'>('test');
  const [adminSiteReturnUrl, setAdminSiteReturnUrl] = useState('');
  const [adminSiteCancelUrl, setAdminSiteCancelUrl] = useState('');

  // Webhook rotated secret one-time banner
  const [rotatedWebhookSecret, setRotatedWebhookSecret] = useState<string | null>(null);
  const [copiedWebhookSecret, setCopiedWebhookSecret] = useState(false);

  // Reconciliation filters
  const [reconMethod, setReconMethod] = useState('');
  const [reconAccountId, setReconAccountId] = useState('');
  const [reconStatus, setReconStatus] = useState('');
  const [reconFrom, setReconFrom] = useState('');
  const [reconTo, setReconTo] = useState('');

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

  const selectPaymentForVerification = useCallback(
    (p: PaymentRecord) => {
      setSelectedVerifyPaymentId(p.id);
      const sub = data?.paymentSubmissions.find((s) => s.paymentId === p.id);
      setVerifyTrxId(p.submittedTrxId || sub?.trxId || '');
      setVerifyAmount(sub?.submittedAmountDecimal || p.amountDecimal);
      setVerifyRcvId(p.receivingAccountId || '');
      setVerifyEvidenceRef('');
      setVerifyNotes('');
      setActiveTab('manual_verification');
    },
    [data]
  );

  const awaitingManualPayments = useMemo(() => {
    if (!data) return [];
    return data.payments.filter((p) =>
      ['submitted', 'under_review', 'pending', 'verifying', 'failed'].includes(p.status)
    );
  }, [data]);

  const selectedPaymentObj = useMemo(
    () => data?.payments.find((p) => p.id === selectedVerifyPaymentId) || awaitingManualPayments[0] || null,
    [data, selectedVerifyPaymentId, awaitingManualPayments]
  );

  useEffect(() => {
    if (selectedPaymentObj && !selectedVerifyPaymentId) {
      setSelectedVerifyPaymentId(selectedPaymentObj.id);
      const sub = data?.paymentSubmissions.find((s) => s.paymentId === selectedPaymentObj.id);
      setVerifyTrxId(selectedPaymentObj.submittedTrxId || sub?.trxId || '');
      setVerifyAmount(sub?.submittedAmountDecimal || selectedPaymentObj.amountDecimal);
      setVerifyRcvId(selectedPaymentObj.receivingAccountId || '');
    }
  }, [selectedPaymentObj, selectedVerifyPaymentId, data]);

  const handleRcvQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setRcvQrDataUrl(null);
      setRcvQrName(null);
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 500 * 1024) {
      setError('QR image must be PNG/JPEG/WebP and 500KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRcvQrDataUrl(reader.result);
        setRcvQrName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-xl mx-auto my-20 bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <Lock className="w-8 h-8 text-slate-700 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-900">Platform Administrator Console</h1>
        <p className="text-sm text-slate-600">
          Sign in with an authorized platform administrator account to configure receiving accounts, payment channels, verification queues, and audit trails.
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

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'methods', label: 'Payment Methods', icon: WalletCards },
    { id: 'receiving_accounts', label: 'Receiving Accounts', icon: Landmark },
    { id: 'websites', label: 'Websites & Domains', icon: Globe },
    { id: 'transactions', label: 'Transactions', icon: Layers },
    { id: 'submissions', label: 'Payment Submissions', icon: FileSearch },
    { id: 'verification_queue', label: 'Verification Queue', icon: ShieldCheck },
    { id: 'manual_verification', label: 'Manual Verification', icon: ClipboardCheck },
    { id: 'webhooks', label: 'Webhooks', icon: Webhook },
    { id: 'reconciliation', label: 'Reconciliation', icon: RefreshCw },
    { id: 'api_keys', label: 'API Keys', icon: KeyRound },
    { id: 'audits', label: 'Audit Logs', icon: Activity },
    { id: 'system_health', label: 'System Health', icon: Server },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const accountById = new Map(data.receivingAccounts.map((a) => [a.id, a]));
  const filteredPayments =
    txStatusFilter === 'all'
      ? data.payments
      : data.payments.filter((p) => p.status === txStatusFilter);
  const queuePayments = data.payments.filter((p) =>
    ['submitted', 'verifying', 'under_review'].includes(p.status)
  );
  const selectedSubmission = selectedPaymentObj
    ? data.paymentSubmissions.find((s) => s.paymentId === selectedPaymentObj.id) || null
    : null;

  return (
    <div className="min-h-[calc(100vh-65px)] flex bg-slate-50">
      <aside className="w-64 bg-slate-900 text-slate-100 shrink-0 hidden lg:flex flex-col justify-between p-4">
        <div className="space-y-5">
          <div className="px-2 pt-1">
            <div className="text-xs text-slate-400">Platform Governance</div>
            <div className="text-sm font-semibold text-white mt-0.5">BanglaXpress Admin</div>
          </div>
          <nav className="space-y-0.5">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active ? 'bg-emerald-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{t.label}</span>
                  </span>
                  {t.id === 'manual_verification' && queuePayments.length > 0 ? (
                    <span className="font-mono text-[11px] tabular-nums text-emerald-300">
                      {queuePayments.length}
                    </span>
                  ) : null}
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

      <div className="flex-1 min-w-0 p-6 lg:p-8 max-w-[1260px] space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <div className="text-xs text-slate-500">
              Admin Console / {tabs.find((t) => t.id === activeTab)?.label}
            </div>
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

        {error ? (
          <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-900">
            {notice}
          </div>
        ) : null}

        {/* 1. OVERVIEW */}
        {activeTab === 'overview' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Revenue (Succeeded)</div>
                <div className="text-xl font-bold text-emerald-700 font-mono tabular-nums mt-2">
                  BDT {data.metrics.verifiedRevenueBdt}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Unverified Submissions</div>
                <div className="text-xl font-bold text-amber-700 font-mono tabular-nums mt-2">
                  BDT {data.metrics.pendingSubmissionBdt}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Total Requests</div>
                <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {data.metrics.totalPaymentRequests}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Payments</div>
                <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {data.metrics.verifiedPaymentsCount}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Pending / Review / Failed</div>
                <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {data.metrics.pendingSubmissionsCount} / {data.metrics.underReviewCount} / {data.metrics.failedCount}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-semibold text-slate-900">Channel Distribution</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Channel</th>
                      <th className="px-6 py-3 font-medium text-right">Requests</th>
                      <th className="px-6 py-3 font-medium text-right">Verified Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.metrics.methodDistribution.map((m) => (
                      <tr key={m.code}>
                        <td className="px-6 py-3 uppercase font-medium text-slate-900">{m.code}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">{m.count}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right text-emerald-700">
                          BDT {m.verifiedBdt}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-semibold text-slate-900">Receiving Account Utilization</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Account</th>
                      <th className="px-6 py-3 font-medium">Channel · Env</th>
                      <th className="px-6 py-3 font-medium text-right">Daily Used / Limit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.receivingAccounts.slice(0, 6).map((acc) => (
                      <tr key={acc.id}>
                        <td className="px-6 py-3 font-medium text-slate-900">{acc.displayName}</td>
                        <td className="px-6 py-3 uppercase text-slate-600">
                          {acc.paymentMethodCode} · {acc.environment}
                        </td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          {acc.dailyUsedDecimal} / {acc.dailyLimitDecimal}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Merchant Governance & Live Mode Enablement */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Merchants & Live Processing Governance
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Merchant ID</th>
                      <th className="px-6 py-3 font-medium">Business</th>
                      <th className="px-6 py-3 font-medium">Email</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium">Live Mode</th>
                      <th className="px-6 py-3 font-medium text-right">Controls</th>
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
                        <td className="px-6 py-3 font-medium">
                          {m.liveProcessingEnabled ? (
                            <span className="text-emerald-700">Live Enabled</span>
                          ) : (
                            <span className="text-slate-500">Sandbox Only</span>
                          )}
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/merchants/${m.id}/live`, {
                                method: 'POST',
                                body: JSON.stringify({ liveProcessingEnabled: !m.liveProcessingEnabled }),
                              });
                              setNotice(
                                `${m.businessName} live processing ${!m.liveProcessingEnabled ? 'enabled' : 'disabled'}.`
                              );
                              await loadAdmin();
                            }}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            {m.liveProcessingEnabled ? 'Disable Live' : 'Enable Live'}
                          </button>
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/merchants/${m.id}/status`, {
                                method: 'POST',
                                body: JSON.stringify({ status: m.status === 'active' ? 'suspended' : 'active' }),
                              });
                              setNotice(`Merchant ${m.businessName} status updated.`);
                              await loadAdmin();
                            }}
                            className="text-slate-700 hover:underline font-medium"
                          >
                            {m.status === 'active' ? 'Suspend' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 1B. ANALYTICS */}
        {activeTab === 'analytics' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verification Success Rate</div>
                <div className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-2">
                  {data.metrics.verificationSuccessRate ?? 100}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Webhook Delivery Rate</div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {data.metrics.webhookDeliverySuccessRate ?? 100}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Account Daily Utilization</div>
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-2">
                  {data.metrics.receivingAccountUtilizationPct ?? 0}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Verified Revenue (BDT)</div>
                <div className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-2">
                  {data.metrics.verifiedRevenueBdt}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-semibold text-slate-900">Daily Verified Volume</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Date</th>
                      <th className="px-6 py-3 font-medium text-right">Verified Count</th>
                      <th className="px-6 py-3 font-medium text-right">Verified Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.metrics.dailyVolume.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-6 py-6 text-center text-slate-500">
                          No verified daily settlement volume recorded yet.
                        </td>
                      </tr>
                    ) : (
                      data.metrics.dailyVolume.map((d) => (
                        <tr key={d.date}>
                          <td className="px-6 py-3 font-mono">{d.date}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right">{d.count}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right text-emerald-700">
                            BDT {d.verifiedBdt.toFixed(2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-semibold text-slate-900">Channel Provider Readiness</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Channel</th>
                      <th className="px-6 py-3 font-medium">Sandbox</th>
                      <th className="px-6 py-3 font-medium">Live Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.systemHealth.channelReadiness || []).map((c) => (
                      <tr key={c.code}>
                        <td className="px-6 py-3 font-medium text-slate-900">{c.displayName}</td>
                        <td className="px-6 py-3 text-emerald-700">Available</td>
                        <td className="px-6 py-3">
                          <StatusText status={c.liveModeStatus.toLowerCase()} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 2. PAYMENT METHODS */}
        {activeTab === 'methods' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Configured Payment Channels
                </h2>
              </div>
              <div className="divide-y divide-slate-100">
                {data.paymentMethodConfigs.map((m) => (
                  <div key={m.id} className="p-6 flex flex-wrap items-start justify-between gap-4 text-xs">
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-semibold text-slate-900">{m.displayName}</span>
                        <span className="font-mono text-slate-500">{m.code}</span>
                        <span className="text-slate-400">·</span>
                        <span className="uppercase text-slate-600">{m.category}</span>
                        <span className="text-slate-400">·</span>
                        <StatusText status={m.isEnabled ? 'enabled' : 'disabled'} />
                      </div>
                      <p className="text-slate-600">{m.defaultInstructions}</p>
                      <div className="text-slate-500 pt-1">
                        Sandbox: {m.sandboxSupported ? 'Yes' : 'No'} · Automatic API Verification: {m.automaticVerificationAvailable ? 'Active' : 'Manual / Pending Official API'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          await adminFetch(`/api/admin/payment-methods/${m.code}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isEnabled: !m.isEnabled }),
                          });
                          setNotice(`Channel ${m.displayName} ${!m.isEnabled ? 'enabled' : 'disabled'}.`);
                          await loadAdmin();
                        }}
                        className="px-3 py-1.5 border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {m.isEnabled ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await adminFetch('/api/admin/payment-methods', {
                    method: 'POST',
                    body: JSON.stringify({
                      code: newMethodCode,
                      displayName: newMethodName,
                      category: newMethodCategory,
                      defaultInstructions: newMethodInstructions,
                    }),
                  });
                  setNewMethodCode('');
                  setNewMethodName('');
                  setNewMethodInstructions('');
                  setNotice('Custom payment method created.');
                  await loadAdmin();
                } catch (err: unknown) {
                  setError(err instanceof Error ? err.message : 'Failed to create payment method.');
                } finally {
                  setBusy(false);
                }
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">Add Custom Payment Channel</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Channel Code</label>
                  <input
                    type="text"
                    required
                    value={newMethodCode}
                    onChange={(e) => setNewMethodCode(e.target.value)}
                    placeholder="e.g. upay or dutch_bank"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                  <input
                    type="text"
                    required
                    value={newMethodName}
                    onChange={(e) => setNewMethodName(e.target.value)}
                    placeholder="e.g. Upay Merchant"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={newMethodCategory}
                    onChange={(e) => setNewMethodCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="mfs">MFS</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="qr">QR</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Default Checkout Instructions</label>
                <input
                  type="text"
                  value={newMethodInstructions}
                  onChange={(e) => setNewMethodInstructions(e.target.value)}
                  placeholder="Instructions displayed to customers during checkout..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                disabled={busy}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                Create Payment Channel
              </button>
            </form>
          </div>
        ) : null}

        {/* 3. RECEIVING ACCOUNTS */}
        {activeTab === 'receiving_accounts' ? (
          <div className="space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await adminFetch('/api/admin/receiving-accounts', {
                    method: 'POST',
                    body: JSON.stringify({
                      paymentMethodCode: rcvMethodCode,
                      environment: rcvEnv,
                      accountType: rcvType,
                      displayName: rcvDisplayName,
                      accountNumberOrIdentifier: rcvNumber,
                      instructions: rcvInstructions,
                      minAmountDecimal: rcvMinAmount,
                      maxAmountDecimal: rcvMaxAmount,
                      dailyLimitDecimal: rcvDailyLimit,
                      priority: Number(rcvPriority),
                      merchantId: rcvMerchantId || null,
                      eligibilityVerified: rcvEligibility,
                      termsAccepted: rcvTerms,
                      qrImageDataUrl: rcvQrDataUrl,
                    }),
                  });
                  setRcvDisplayName('');
                  setRcvNumber('');
                  setRcvInstructions('');
                  setRcvQrDataUrl(null);
                  setRcvQrName(null);
                  setNotice('Receiving account added and encrypted.');
                  await loadAdmin();
                } catch (err: unknown) {
                  setError(err instanceof Error ? err.message : 'Failed to create receiving account.');
                } finally {
                  setBusy(false);
                }
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">Add Receiving Account</h2>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Channel *</label>
                  <select
                    value={rcvMethodCode}
                    onChange={(e) => setRcvMethodCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {data.paymentMethodConfigs.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.displayName} ({m.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Environment *</label>
                  <select
                    value={rcvEnv}
                    onChange={(e) => setRcvEnv(e.target.value as 'test' | 'live')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="test">Test (Sandbox)</option>
                    <option value="live">Live (Production)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Account Type *</label>
                  <select
                    value={rcvType}
                    onChange={(e) => setRcvType(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Scope Merchant (optional)</label>
                  <select
                    value={rcvMerchantId}
                    onChange={(e) => setRcvMerchantId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Platform-wide default</option>
                    {data.merchants.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.businessName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Display Label *</label>
                  <input
                    type="text"
                    required
                    value={rcvDisplayName}
                    onChange={(e) => setRcvDisplayName(e.target.value)}
                    placeholder="e.g. Dhaka Store bKash Merchant #1"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Account Number / Identifier *
                  </label>
                  <input
                    type="text"
                    required
                    value={rcvNumber}
                    onChange={(e) => setRcvNumber(e.target.value)}
                    placeholder="017XXXXXXXX or Bank A/C"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    QR Code Image (optional, max 500KB)
                  </label>
                  <label className="flex items-center gap-2 px-3 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{rcvQrName || 'Upload QR PNG/JPG/WebP'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleRcvQrUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Min BDT</label>
                  <input
                    type="number"
                    step="0.01"
                    value={rcvMinAmount}
                    onChange={(e) => setRcvMinAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Max BDT</label>
                  <input
                    type="number"
                    step="0.01"
                    value={rcvMaxAmount}
                    onChange={(e) => setRcvMaxAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Daily Limit BDT</label>
                  <input
                    type="number"
                    step="0.01"
                    value={rcvDailyLimit}
                    onChange={(e) => setRcvDailyLimit(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Routing Priority (1 = highest)</label>
                  <input
                    type="number"
                    min="1"
                    max="999"
                    value={rcvPriority}
                    onChange={(e) => setRcvPriority(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Checkout Payment Instructions *
                </label>
                <input
                  type="text"
                  required
                  value={rcvInstructions}
                  onChange={(e) => setRcvInstructions(e.target.value)}
                  placeholder="Step-by-step instructions shown to customers on Hosted Checkout..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap gap-6 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rcvEligibility}
                    onChange={(e) => setRcvEligibility(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Account eligibility & ownership verified (required for Live)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rcvTerms}
                    onChange={(e) => setRcvTerms(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Provider commercial terms accepted (required for Live)</span>
                </label>
              </div>

              <button
                disabled={busy}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                Save Receiving Account
              </button>
            </form>

            {/* Configured Accounts Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Configured Receiving Accounts</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Display Name</th>
                      <th className="px-6 py-3 font-medium">Channel · Env</th>
                      <th className="px-6 py-3 font-medium">Identifier</th>
                      <th className="px-6 py-3 font-medium text-right">Priority</th>
                      <th className="px-6 py-3 font-medium text-right">Daily Used / Limit</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.receivingAccounts.map((acc) => (
                      <tr key={acc.id}>
                        <td className="px-6 py-3 font-medium text-slate-900">{acc.displayName}</td>
                        <td className="px-6 py-3 uppercase text-slate-600">
                          {acc.paymentMethodCode} · {acc.environment}
                        </td>
                        <td className="px-6 py-3 font-mono text-slate-700">
                          {acc.accountNumberOrIdentifier}
                        </td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">{acc.priority}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          {acc.dailyUsedDecimal} / {acc.dailyLimitDecimal}
                        </td>
                        <td className="px-6 py-3">
                          <StatusText status={acc.isEnabled ? 'enabled' : 'disabled'} />
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          <button
                            onClick={async () => {
                              await adminFetch(`/api/admin/receiving-accounts/${acc.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isEnabled: !acc.isEnabled }),
                              });
                              setNotice(`Receiving account ${acc.displayName} updated.`);
                              await loadAdmin();
                            }}
                            className="text-slate-700 hover:underline font-medium"
                          >
                            {acc.isEnabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            onClick={async () => {
                              const hist = await adminFetch(`/api/admin/receiving-accounts/${acc.id}/history`);
                              setAccountHistory(hist);
                            }}
                            className="text-emerald-700 hover:underline font-medium"
                          >
                            History
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {accountHistory ? (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Account History: {accountHistory.account.displayName} ({accountHistory.payments.length} payments)
                  </h3>
                  <button
                    onClick={() => setAccountHistory(null)}
                    className="text-xs text-slate-500 hover:text-slate-900"
                  >
                    Close
                  </button>
                </div>
                <div className="text-xs text-slate-600">
                  Daily utilization: <span className="font-mono">{accountHistory.account.dailyUsedDecimal} / {accountHistory.account.dailyLimitDecimal} BDT</span> · Verified evidence records: {accountHistory.evidence.length}
                </div>
              </div>
            ) : null}

            {/* Routing Strategy */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await adminFetch('/api/admin/routing-rules', {
                  method: 'POST',
                  body: JSON.stringify({
                    paymentMethodCode: ruleMethod,
                    environment: ruleEnv,
                    strategy: ruleStrategy,
                  }),
                });
                setNotice(`Routing rule saved for ${ruleMethod} (${ruleEnv}).`);
                await loadAdmin();
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-end gap-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
                <select
                  value={ruleMethod}
                  onChange={(e) => setRuleMethod(e.target.value)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {data.paymentMethodConfigs.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Env</label>
                <select
                  value={ruleEnv}
                  onChange={(e) => setRuleEnv(e.target.value as 'test' | 'live')}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="test">Test</option>
                  <option value="live">Live</option>
                </select>
              </div>
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-medium text-slate-700 mb-1">Account Routing Strategy</label>
                <select
                  value={ruleStrategy}
                  onChange={(e) => setRuleStrategy(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="priority_lowest_utilization">Priority + Lowest Daily Utilization</option>
                  <option value="exact_priority">Strict Priority Order</option>
                  <option value="priority_round_robin">Priority Round Robin</option>
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                Save Routing Rule
              </button>
            </form>
          </div>
        ) : null}

        {/* 4. TRANSACTIONS */}
        {activeTab === 'transactions' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {['all', 'pending', 'submitted', 'under_review', 'succeeded', 'failed', 'cancelled', 'expired'].map(
                (st) => (
                  <button
                    key={st}
                    onClick={() => setTxStatusFilter(st)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                      txStatusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {st.replace(/_/g, ' ').toUpperCase()}
                  </button>
                )
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium">Order Ref</th>
                      <th className="px-6 py-3 font-medium">Channel · Env</th>
                      <th className="px-6 py-3 font-medium">Receiving Account</th>
                      <th className="px-6 py-3 font-medium">TrxID</th>
                      <th className="px-6 py-3 font-medium text-right">Amount</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((p) => {
                      const rcv = p.receivingAccountId ? accountById.get(p.receivingAccountId) : null;
                      return (
                        <tr key={p.id}>
                          <td className="px-6 py-3 font-mono">{p.id}</td>
                          <td className="px-6 py-3 font-mono">{p.merchantOrderRef}</td>
                          <td className="px-6 py-3 uppercase text-slate-600">
                            {p.paymentMethod} · {p.environment}
                          </td>
                          <td className="px-6 py-3 text-slate-700">{rcv?.displayName || p.receivingAccountId || '—'}</td>
                          <td className="px-6 py-3 font-mono text-slate-700">{p.submittedTrxId || '—'}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right font-medium">
                            {p.currency} {p.amountDecimal}
                          </td>
                          <td className="px-6 py-3">
                            <StatusText status={p.status} simulated={p.isSimulated} />
                          </td>
                          <td className="px-6 py-3 text-right">
                            {['submitted', 'under_review', 'pending', 'failed'].includes(p.status) ? (
                              <button
                                onClick={() => selectPaymentForVerification(p)}
                                className="text-emerald-700 hover:underline font-medium"
                              >
                                Verify
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 5. PAYMENT SUBMISSIONS */}
        {activeTab === 'submissions' ? (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Submission ID</th>
                    <th className="px-6 py-3 font-medium">Payment ID</th>
                    <th className="px-6 py-3 font-medium">Channel</th>
                    <th className="px-6 py-3 font-medium">TrxID</th>
                    <th className="px-6 py-3 font-medium">Sender Phone</th>
                    <th className="px-6 py-3 font-medium text-right">Amount</th>
                    <th className="px-6 py-3 font-medium">Receipt</th>
                    <th className="px-6 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.paymentSubmissions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-6 py-3 font-mono">{s.id}</td>
                      <td className="px-6 py-3 font-mono text-slate-700">{s.paymentId}</td>
                      <td className="px-6 py-3 uppercase">{s.paymentMethodCode}</td>
                      <td className="px-6 py-3 font-mono font-semibold text-slate-900">{s.trxId}</td>
                      <td className="px-6 py-3 font-mono text-slate-600">{s.senderPhone || '—'}</td>
                      <td className="px-6 py-3 font-mono tabular-nums text-right">
                        {s.currency} {s.submittedAmountDecimal}
                      </td>
                      <td className="px-6 py-3">{s.receiptImageValidated ? 'Attached' : 'None'}</td>
                      <td className="px-6 py-3">
                        <StatusText status={s.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {/* 6. VERIFICATION QUEUE */}
        {activeTab === 'verification_queue' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Payments Awaiting Verification ({queuePayments.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium">Order Ref</th>
                      <th className="px-6 py-3 font-medium">Channel</th>
                      <th className="px-6 py-3 font-medium">Submitted TrxID</th>
                      <th className="px-6 py-3 font-medium text-right">Amount</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Desk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {queuePayments.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-6 py-8 text-center text-slate-500">
                          No submissions currently awaiting verification.
                        </td>
                      </tr>
                    ) : (
                      queuePayments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-6 py-3 font-mono">{p.id}</td>
                          <td className="px-6 py-3 font-mono">{p.merchantOrderRef}</td>
                          <td className="px-6 py-3 uppercase">{p.paymentMethod}</td>
                          <td className="px-6 py-3 font-mono font-semibold">{p.submittedTrxId || '—'}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right">
                            {p.currency} {p.amountDecimal}
                          </td>
                          <td className="px-6 py-3">
                            <StatusText status={p.status} />
                          </td>
                          <td className="px-6 py-3 text-right">
                            <button
                              onClick={() => selectPaymentForVerification(p)}
                              className="px-3 py-1 bg-emerald-700 text-white rounded-md font-medium hover:bg-emerald-800"
                            >
                              Inspect & Verify
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Recorded Verification Evidence</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Evidence ID</th>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium">Method</th>
                      <th className="px-6 py-3 font-medium">Provider / Statement Ref</th>
                      <th className="px-6 py-3 font-medium">TrxID</th>
                      <th className="px-6 py-3 font-medium text-right">Verified Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.verificationEvidence.map((ev) => (
                      <tr key={ev.id}>
                        <td className="px-6 py-3 font-mono">{ev.id}</td>
                        <td className="px-6 py-3 font-mono">{ev.paymentId}</td>
                        <td className="px-6 py-3 font-mono">{ev.verificationMethod}</td>
                        <td className="px-6 py-3 font-mono text-slate-700">{ev.providerRef}</td>
                        <td className="px-6 py-3 font-mono">{ev.trxId || '—'}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">
                          {ev.currency} {ev.verifiedAmountDecimal}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 7. MANUAL VERIFICATION DESK */}
        {activeTab === 'manual_verification' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Manual Payment Verification Desk
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verify incoming customer TrxIDs against actual receiving-account statements or merchant app records before approving settlement and dispatching signed webhooks.
                  </p>
                </div>
                <select
                  value={selectedPaymentObj?.id || ''}
                  onChange={(e) => {
                    const found = data.payments.find((p) => p.id === e.target.value);
                    if (found) selectPaymentForVerification(found);
                  }}
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white min-w-[260px]"
                >
                  {awaitingManualPayments.length === 0 ? (
                    <option value="">No pending payments</option>
                  ) : (
                    awaitingManualPayments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.merchantOrderRef} · {p.paymentMethod.toUpperCase()} · {p.amountDecimal} BDT ({p.status})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {selectedPaymentObj ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Payment & Submission Evidence Summary */}
                  <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">Submitted Payment Details</span>
                      <StatusText status={selectedPaymentObj.status} />
                    </div>
                    <dl className="space-y-2.5">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Payment ID</dt>
                        <dd className="font-mono text-slate-900">{selectedPaymentObj.id}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Environment</dt>
                        <dd className="uppercase font-medium">{selectedPaymentObj.environment}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Expected Amount</dt>
                        <dd className="font-mono font-bold tabular-nums text-slate-900">
                          {selectedPaymentObj.currency} {selectedPaymentObj.amountDecimal}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Assigned Account</dt>
                        <dd className="text-right font-medium text-slate-900">
                          {selectedPaymentObj.receivingAccountId
                            ? accountById.get(selectedPaymentObj.receivingAccountId)?.displayName ||
                              selectedPaymentObj.receivingAccountId
                            : 'Unassigned'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Customer TrxID</dt>
                        <dd className="font-mono font-semibold text-slate-900">
                          {selectedPaymentObj.submittedTrxId || selectedSubmission?.trxId || 'Not submitted'}
                        </dd>
                      </div>
                      {selectedSubmission ? (
                        <>
                          <div className="flex justify-between gap-2">
                            <dt className="text-slate-500">Sender Phone</dt>
                            <dd className="font-mono">{selectedSubmission.senderPhone || '—'}</dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-slate-500">Submitted Amount</dt>
                            <dd className="font-mono tabular-nums">
                              {selectedSubmission.currency} {selectedSubmission.submittedAmountDecimal}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt className="text-slate-500">Receipt Note</dt>
                            <dd className="text-slate-700">{selectedSubmission.receiptNote || '—'}</dd>
                          </div>
                        </>
                      ) : null}
                    </dl>
                    {selectedSubmission?.receiptDataUrl ? (
                      <div className="pt-3 border-t border-slate-200 space-y-1.5">
                        <div className="text-[11px] font-medium text-slate-500">Customer Receipt Upload</div>
                        <img
                          src={selectedSubmission.receiptDataUrl}
                          alt="Submitted payment receipt"
                          className="max-h-48 rounded-lg border border-slate-200 object-contain bg-white"
                        />
                      </div>
                    ) : null}
                  </div>

                  {/* Officer Decision Form */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Verified TrxID from Receiving Account *
                        </label>
                        <input
                          type="text"
                          value={verifyTrxId}
                          onChange={(e) => setVerifyTrxId(e.target.value)}
                          placeholder="Confirm exact TrxID"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Verified Settled Amount ({selectedPaymentObj.currency}) *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={verifyAmount}
                          onChange={(e) => setVerifyAmount(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Receiving Account Confirmed
                        </label>
                        <select
                          value={verifyRcvId}
                          onChange={(e) => setVerifyRcvId(e.target.value)}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">Use assigned account</option>
                          {data.receivingAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.displayName} ({acc.accountNumberMasked})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Receiving Account Evidence Ref (Statement / SMS / Portal ID)
                        </label>
                        <input
                          type="text"
                          value={verifyEvidenceRef}
                          onChange={(e) => setVerifyEvidenceRef(e.target.value)}
                          placeholder="e.g. STMT-20261204-8821"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Verification Officer Audit Notes *
                      </label>
                      <textarea
                        rows={2}
                        value={verifyNotes}
                        onChange={(e) => setVerifyNotes(e.target.value)}
                        placeholder="Record receiving account check outcome (e.g. Verified BDT 1250.00 settled in merchant portal statement)..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-2">
                      <button
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setError(null);
                          try {
                            await adminFetch(`/api/admin/payments/${selectedPaymentObj.id}/manual-verify`, {
                              method: 'POST',
                              body: JSON.stringify({
                                decision: 'approve',
                                notes: verifyNotes,
                                verifiedTrxId: verifyTrxId,
                                verifiedAmountDecimal: verifyAmount,
                                verifiedReceivingAccountId: verifyRcvId || undefined,
                                receivingAccountEvidenceRef: verifyEvidenceRef || undefined,
                              }),
                            });
                            setNotice(
                              `Payment ${selectedPaymentObj.id} approved with evidence. Signed payment.succeeded webhook dispatched.`
                            );
                            setSelectedVerifyPaymentId('');
                            await loadAdmin();
                          } catch (err: unknown) {
                            setError(err instanceof Error ? err.message : 'Approval failed.');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Approve & Verify Payment
                      </button>
                      <button
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setError(null);
                          try {
                            await adminFetch(`/api/admin/payments/${selectedPaymentObj.id}/manual-verify`, {
                              method: 'POST',
                              body: JSON.stringify({
                                decision: 'mark_under_review',
                                notes: verifyNotes || 'Flagged for secondary statement inspection',
                              }),
                            });
                            setNotice(`Payment ${selectedPaymentObj.id} marked under_review.`);
                            await loadAdmin();
                          } catch (err: unknown) {
                            setError(err instanceof Error ? err.message : 'Action failed.');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                      >
                        Mark Under Review
                      </button>
                      <button
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setError(null);
                          try {
                            await adminFetch(`/api/admin/payments/${selectedPaymentObj.id}/manual-verify`, {
                              method: 'POST',
                              body: JSON.stringify({
                                decision: 'reject',
                                notes: verifyNotes || 'Transaction not found on receiving account statement',
                              }),
                            });
                            setNotice(`Payment ${selectedPaymentObj.id} rejected.`);
                            setSelectedVerifyPaymentId('');
                            await loadAdmin();
                          } catch (err: unknown) {
                            setError(err instanceof Error ? err.message : 'Rejection failed.');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                      >
                        Reject Submission
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-slate-500">
                  No payments currently require manual verification.
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Manual Verification Decision Log</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Action ID</th>
                      <th className="px-6 py-3 font-medium">Payment ID</th>
                      <th className="px-6 py-3 font-medium">Decision</th>
                      <th className="px-6 py-3 font-medium">Evidence ID</th>
                      <th className="px-6 py-3 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.manualVerificationActions.map((act) => (
                      <tr key={act.id}>
                        <td className="px-6 py-3 font-mono">{act.id}</td>
                        <td className="px-6 py-3 font-mono">{act.paymentId}</td>
                        <td className="px-6 py-3 uppercase font-medium">{act.decision}</td>
                        <td className="px-6 py-3 font-mono">{act.evidenceId || '—'}</td>
                        <td className="px-6 py-3 text-slate-600">{act.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 8. API KEYS */}
        {activeTab === 'api_keys' ? (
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
                              await adminFetch(`/api/admin/api-keys/${k.id}/revoke`, { method: 'POST' });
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

        {/* 9. WEBSITES & DOMAINS */}
        {activeTab === 'websites' ? (
          <div className="space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await adminFetch('/api/admin/websites', {
                    method: 'POST',
                    body: JSON.stringify({
                      merchantId: adminSiteMerchantId || data.merchants[0]?.id || '',
                      domain: adminSiteDomain,
                      environment: adminSiteEnv,
                      returnUrl: adminSiteReturnUrl || undefined,
                      cancelUrl: adminSiteCancelUrl || undefined,
                    }),
                  });
                  setAdminSiteDomain('');
                  setAdminSiteReturnUrl('');
                  setAdminSiteCancelUrl('');
                  setNotice('Website domain registered.');
                  await loadAdmin();
                } catch (err: unknown) {
                  setError(err instanceof Error ? err.message : 'Failed to create website.');
                } finally {
                  setBusy(false);
                }
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900">Register / Authorize Merchant Website</h2>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Merchant *</label>
                  <select
                    value={adminSiteMerchantId || data.merchants[0]?.id || ''}
                    onChange={(e) => setAdminSiteMerchantId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {data.merchants.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.businessName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Domain *</label>
                  <input
                    type="text"
                    required
                    value={adminSiteDomain}
                    onChange={(e) => setAdminSiteDomain(e.target.value)}
                    placeholder="shop.banglaxpress.store"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Env</label>
                  <select
                    value={adminSiteEnv}
                    onChange={(e) => setAdminSiteEnv(e.target.value as 'test' | 'live')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="test">Test</option>
                    <option value="live">Live</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Return URL</label>
                  <input
                    type="url"
                    value={adminSiteReturnUrl}
                    onChange={(e) => setAdminSiteReturnUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cancel URL</label>
                  <input
                    type="url"
                    value={adminSiteCancelUrl}
                    onChange={(e) => setAdminSiteCancelUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <button
                disabled={busy}
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                Add Website
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Domain</th>
                      <th className="px-6 py-3 font-medium">Merchant</th>
                      <th className="px-6 py-3 font-medium">Env</th>
                      <th className="px-6 py-3 font-medium">Verification</th>
                      <th className="px-6 py-3 font-medium">Enabled</th>
                      <th className="px-6 py-3 font-medium text-right">Volume</th>
                      <th className="px-6 py-3 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.websites.map((w) => {
                      const siteTxs = data.payments.filter((p) => p.originDomain === w.domain);
                      const siteVol = siteTxs
                        .filter((p) => p.status === 'succeeded')
                        .reduce((acc, p) => acc + Number(p.amountDecimal || 0), 0);
                      return (
                        <tr key={w.id}>
                          <td className="px-6 py-3">
                            <div className="font-mono font-medium text-slate-900">{w.domain}</div>
                            {w.verificationToken ? (
                              <div className="font-mono text-[11px] text-slate-400">{w.verificationToken}</div>
                            ) : null}
                          </td>
                          <td className="px-6 py-3 font-mono text-slate-600">{w.merchantId}</td>
                          <td className="px-6 py-3 uppercase">{w.environment}</td>
                          <td className="px-6 py-3">
                            <StatusText status={w.isVerified ? 'verified' : 'pending'} />
                          </td>
                          <td className="px-6 py-3">
                            <StatusText status={w.isEnabled !== false ? 'enabled' : 'disabled'} />
                          </td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right">
                            {siteTxs.length} / BDT {siteVol.toFixed(2)}
                          </td>
                          <td className="px-6 py-3 text-right space-x-3 whitespace-nowrap">
                            <button
                              onClick={async () => {
                                await adminFetch(`/api/admin/websites/${w.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ isVerified: !w.isVerified }),
                                });
                                setNotice(`Website ${w.domain} verification updated.`);
                                await loadAdmin();
                              }}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              {w.isVerified ? 'Unverify' : 'Verify'}
                            </button>
                            <button
                              onClick={async () => {
                                await adminFetch(`/api/admin/websites/${w.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ isEnabled: !(w.isEnabled !== false) }),
                                });
                                setNotice(`Website ${w.domain} toggled.`);
                                await loadAdmin();
                              }}
                              className="text-slate-700 hover:underline font-medium"
                            >
                              {w.isEnabled !== false ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              onClick={async () => {
                                await adminFetch(`/api/admin/websites/${w.id}`, { method: 'DELETE' });
                                setNotice(`Website ${w.domain} deleted.`);
                                await loadAdmin();
                              }}
                              className="text-red-700 hover:underline font-medium"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 10. WEBHOOKS */}
        {activeTab === 'webhooks' ? (
          <div className="space-y-6">
            {rotatedWebhookSecret ? (
              <div className="bg-slate-900 text-slate-100 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-emerald-400">
                    Rotated Webhook Signing Secret (copied once — never shown again)
                  </div>
                  <div className="font-mono text-xs break-all select-all">{rotatedWebhookSecret}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(rotatedWebhookSecret);
                      setCopiedWebhookSecret(true);
                      setTimeout(() => setCopiedWebhookSecret(false), 1800);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md"
                  >
                    {copiedWebhookSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedWebhookSecret ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    onClick={() => setRotatedWebhookSecret(null)}
                    className="px-3 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ) : null}

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Registered Merchant Webhook Endpoints</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Endpoint ID</th>
                      <th className="px-6 py-3 font-medium">URL</th>
                      <th className="px-6 py-3 font-medium">Env · Hint</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.webhookEndpoints.map((ep) => (
                      <tr key={ep.id}>
                        <td className="px-6 py-3 font-mono">{ep.id}</td>
                        <td className="px-6 py-3 font-mono text-slate-900">{ep.url}</td>
                        <td className="px-6 py-3 font-mono uppercase text-slate-600">
                          {ep.environment} · ••••{ep.signingSecretHint}
                        </td>
                        <td className="px-6 py-3">
                          <StatusText status={ep.isActive ? 'active' : 'disabled'} />
                        </td>
                        <td className="px-6 py-3 text-right">
                          <button
                            onClick={async () => {
                              const json = await adminFetch(`/api/admin/webhooks/${ep.id}/rotate-secret`, {
                                method: 'POST',
                              });
                              setRotatedWebhookSecret(json.oneTimeSigningSecret);
                              setNotice(`Rotated signing secret for endpoint ${ep.id}.`);
                              await loadAdmin();
                            }}
                            className="text-emerald-700 hover:underline font-medium"
                          >
                            Rotate Secret
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Webhook Delivery Attempts</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Delivery ID</th>
                      <th className="px-6 py-3 font-medium">Event ID</th>
                      <th className="px-6 py-3 font-medium">Attempt</th>
                      <th className="px-6 py-3 font-medium">HTTP</th>
                      <th className="px-6 py-3 font-medium">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.webhookDeliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="px-6 py-3 font-mono">{d.id}</td>
                        <td className="px-6 py-3 font-mono text-slate-600">{d.webhookEventId}</td>
                        <td className="px-6 py-3 font-mono tabular-nums">#{d.attemptNumber}</td>
                        <td className="px-6 py-3 font-mono tabular-nums">{d.httpStatus ?? '—'}</td>
                        <td className="px-6 py-3">
                          <StatusText status={d.deliveryStatus} />
                        </td>
                        <td className="px-6 py-3 text-right">
                          {d.deliveryStatus === 'failed' ? (
                            <button
                              onClick={async () => {
                                await adminFetch(`/api/admin/webhooks/deliveries/${d.id}/retry`, {
                                  method: 'POST',
                                });
                                setNotice(`Retried webhook delivery ${d.id}.`);
                                await loadAdmin();
                              }}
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

        {/* 11. RECONCILIATION & EXPORTS */}
        {activeTab === 'reconciliation' ? (() => {
          const reconRows = data.payments.filter((p) => {
            if (reconMethod && p.paymentMethod !== reconMethod) return false;
            if (reconAccountId && p.receivingAccountId !== reconAccountId) return false;
            if (reconStatus && p.status !== reconStatus) return false;
            if (reconFrom && new Date(p.createdAt) < new Date(reconFrom)) return false;
            if (reconTo && new Date(p.createdAt) > new Date(`${reconTo}T23:59:59Z`)) return false;
            return true;
          });
          return (
            <div className="space-y-6">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900">
                <strong className="font-semibold">Non-Custodial Reporting Policy:</strong> Payment verification confirms customer transfers settled directly into configured receiving accounts. Bank/MFS payouts are not pooled or held by BanglaXpress PAY.
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Filter & Export Reconciliation Ledger</h2>
                    <p className="text-xs text-slate-500">
                      Filter by date range, payment method, receiving account, or verification status and export CSV or PDF.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 print:hidden">
                    <button
                      onClick={async () => {
                        const token = await getFreshToken();
                        if (!token) return;
                        const qs = new URLSearchParams();
                        if (reconMethod) qs.set('paymentMethod', reconMethod);
                        if (reconAccountId) qs.set('receivingAccountId', reconAccountId);
                        if (reconStatus) qs.set('status', reconStatus);
                        if (reconFrom) qs.set('from', reconFrom);
                        if (reconTo) qs.set('to', reconTo);
                        const resp = await fetch(`/api/admin/reconciliation/export?${qs.toString()}`, {
                          headers: { Authorization: `Bearer ${token}` },
                        });
                        const csvText = await resp.text();
                        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = 'banglaxpress-reconciliation.csv';
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export CSV</span>
                    </button>
                    <button
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print / PDF</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 print:hidden">
                  <select
                    value={reconMethod}
                    onChange={(e) => setReconMethod(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Methods</option>
                    {data.paymentMethodConfigs.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reconAccountId}
                    onChange={(e) => setReconAccountId(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Receiving Accounts</option>
                    {data.receivingAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reconStatus}
                    onChange={(e) => setReconStatus(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Statuses</option>
                    {['succeeded', 'submitted', 'under_review', 'pending', 'failed', 'expired'].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={reconFrom}
                    onChange={(e) => setReconFrom(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="date"
                    value={reconTo}
                    onChange={(e) => setReconTo(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 print:hidden">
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
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Filtered Reconciliation Rows ({reconRows.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="px-6 py-3 font-medium">Payment ID</th>
                        <th className="px-6 py-3 font-medium">Order Ref</th>
                        <th className="px-6 py-3 font-medium">Channel</th>
                        <th className="px-6 py-3 font-medium">TrxID</th>
                        <th className="px-6 py-3 font-medium text-right">Amount</th>
                        <th className="px-6 py-3 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reconRows.slice(0, 40).map((p) => (
                        <tr key={p.id}>
                          <td className="px-6 py-3 font-mono">{p.id}</td>
                          <td className="px-6 py-3 font-mono">{p.merchantOrderRef}</td>
                          <td className="px-6 py-3 uppercase">{p.paymentMethod}</td>
                          <td className="px-6 py-3 font-mono">{p.submittedTrxId || '—'}</td>
                          <td className="px-6 py-3 font-mono tabular-nums text-right">
                            {p.currency} {p.amountDecimal}
                          </td>
                          <td className="px-6 py-3">
                            <StatusText status={p.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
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
          );
        })() : null}

        {/* 12. AUDIT LOGS */}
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
                <div className="text-xs text-slate-500">Registered Channel Adapters</div>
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

        {/* 13. SYSTEM HEALTH & AUTOMATION */}
        {activeTab === 'system_health' ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">PostgreSQL Status</div>
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 mt-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{data.systemHealth.databaseConnected ? 'Connected' : 'Down'} ({data.systemHealth.databaseQueryMs}ms)</span>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">AES-256 Encryption Key</div>
                <div className="text-sm font-semibold text-slate-900 mt-2">
                  {data.systemHealth.encryptionKeyConfigured ? 'Configured (Env)' : 'Fallback / Check Env'}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Registered Adapters</div>
                <div className="text-xs font-mono text-slate-800 mt-2">
                  {data.systemHealth.registeredAdapters.map((a) => a.code).join(', ')}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="text-xs text-slate-500">Official Domain Ecosystem</div>
                <div className="text-xs font-mono text-emerald-700 mt-2">
                  {data.systemHealth.officialDomains?.app || 'https://banglaxpress.store'}
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Background Automation Jobs</h2>
                  <p className="text-xs text-slate-500">
                    Trigger scheduled payment expiry, webhook exponential-backoff retries, receiving account monitoring, or daily reconciliation.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'all', label: 'Run All Jobs' },
                    { id: 'expire_stale_payments', label: 'Expire Stale Payments' },
                    { id: 'webhook_retry_queue', label: 'Process Webhook Retries' },
                    { id: 'monitor_receiving_accounts', label: 'Monitor Accounts' },
                    { id: 'daily_reconciliation', label: 'Daily Reconciliation' },
                  ].map((j) => (
                    <button
                      key={j.id}
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await adminFetch('/api/admin/automation/run', {
                            method: 'POST',
                            body: JSON.stringify({ job: j.id }),
                          });
                          setNotice(`Background job '${j.id}' completed.`);
                          await loadAdmin();
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                    >
                      <Play className="w-3 h-3" />
                      <span>{j.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Job</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Processed</th>
                      <th className="px-4 py-2.5 font-medium">Summary</th>
                      <th className="px-4 py-2.5 font-medium">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.backgroundJobRuns || []).slice(0, 12).map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-900">{r.jobName}</td>
                        <td className="px-4 py-2.5">
                          <StatusText status={r.status} />
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right">{r.itemsProcessed}</td>
                        <td className="px-4 py-2.5 text-slate-600">{r.summary}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                          {new Date(r.startedAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Structured Public API Request Logs (Correlation IDs)</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Correlation ID</th>
                      <th className="px-6 py-3 font-medium">Method & Path</th>
                      <th className="px-6 py-3 font-medium">Env</th>
                      <th className="px-6 py-3 font-medium text-right">Status</th>
                      <th className="px-6 py-3 font-medium text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.apiRequestLogs || []).slice(0, 25).map((log) => (
                      <tr key={log.id}>
                        <td className="px-6 py-3 font-mono text-slate-600">{log.correlationId}</td>
                        <td className="px-6 py-3 font-mono text-slate-900">
                          {log.method} {log.path}
                        </td>
                        <td className="px-6 py-3 uppercase">{log.environment}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">{log.statusCode}</td>
                        <td className="px-6 py-3 font-mono tabular-nums text-right">{log.latencyMs}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : null}

        {/* 15. SETTINGS */}
        {activeTab === 'settings' ? (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2 text-xs text-slate-700">
              <h2 className="text-sm font-semibold text-slate-900">
                Non-Custodial Platform & Regulatory Posture
              </h2>
              <p className="leading-relaxed">
                BanglaXpress PAY operates exclusively as a non-custodial payment automation, reference tracking, and verification orchestration platform. Customer funds settle directly into configured receiving accounts. Official automatic verification APIs (bKash, Nagad, Rocket, BanglaQR) activate only after storing authorized merchant/acquirer API credentials.
              </p>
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
                BanglaQR Acquiring Institution Onboarding (AES-256-GCM Encrypted)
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
      </div>
    </div>
  );
}
