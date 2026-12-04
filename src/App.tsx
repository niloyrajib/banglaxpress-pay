import { useEffect, useState, useCallback } from 'react';
import { ArrowRight, KeyRound, Lock, QrCode, ShieldCheck, Webhook } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { HostedCheckoutView } from './components/HostedCheckoutView.tsx';
import { MerchantDashboardView } from './components/MerchantDashboardView.tsx';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { DeveloperDocsView } from './components/DeveloperDocsView.tsx';

function resolveInitialPath(): string {
  const path = window.location.pathname || '/';
  const host = window.location.hostname.toLowerCase();
  if (path === '/') {
    if (host.startsWith('pay.')) return '/merchant';
    if (host.startsWith('docs.')) return '/docs';
  }
  return path;
}

function GatewayShell() {
  const { firebaseUser, signInWithGoogle, logout } = useAuth();
  const [pathname, setPathname] = useState(resolveInitialPath);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== window.location.pathname) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, []);

  if (pathname.startsWith('/checkout/')) {
    const token = pathname.slice('/checkout/'.length).split('/')[0];
    return <HostedCheckoutView token={token} onNavigate={navigate} />;
  }

  const host = window.location.hostname.toLowerCase();
  if (host.startsWith('checkout.') && pathname.length > 1) {
    const token = pathname.replace(/^\/+/, '').split('/')[0];
    if (token.startsWith('cs_tok_')) {
      return <HostedCheckoutView token={token} onNavigate={navigate} />;
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 print:hidden">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <button
            onClick={() => navigate('/')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            BanglaXpress PAY
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              onClick={() => navigate('/')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === '/' ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Overview
            </button>
            <button
              onClick={() => navigate('/merchant')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname.startsWith('/merchant') ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Merchant Portal
            </button>
            <button
              onClick={() => navigate('/admin')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname.startsWith('/admin') ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              Admin Console
            </button>
            <button
              onClick={() => navigate('/docs')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname.startsWith('/docs') ? 'text-slate-900 underline underline-offset-4' : ''
              }`}
            >
              API Docs
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {firebaseUser ? (
              <button
                onClick={logout}
                className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            ) : (
              <button
                onClick={signInWithGoogle}
                className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </header>

      {pathname.startsWith('/merchant') ? (
        <MerchantDashboardView onNavigate={navigate} />
      ) : pathname.startsWith('/admin') ? (
        <AdminDashboardView />
      ) : pathname.startsWith('/docs') ? (
        <main className="max-w-6xl mx-auto w-full px-6 py-10">
          <DeveloperDocsView />
        </main>
      ) : (
        <main className="flex-1">
          {/* Editorial Fintech Hero */}
          <section className="max-w-7xl mx-auto px-6 pt-16 pb-14 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-xs font-medium text-emerald-700 tracking-wide">
                Non-Custodial Payment Automation & Verification · banglaxpress.store
              </p>
              <h1 className="text-4xl lg:text-5xl font-bold text-slate-900 tracking-tight leading-[1.12]">
                Independent payment orchestration for bKash, Nagad, Rocket, BanglaQR, and bank transfers.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                BanglaXpress PAY routes customers directly to your configured receiving accounts, captures TrxIDs on hosted checkout, verifies settlements via authorized officer review or official provider APIs, and notifies your websites with HMAC-SHA256 signed webhooks.
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  onClick={() => navigate('/merchant')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap"
                >
                  <span>Open Merchant Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => navigate('/docs')}
                  className="px-5 py-3 text-sm font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  Explore Developer Docs & SDKs
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 bg-slate-900 text-slate-100 rounded-xl p-6 space-y-4 border border-slate-800">
              <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-800 pb-3">
                <span className="font-mono">POST https://api.banglaxpress.store/v1/payments</span>
                <span>REST API v1</span>
              </div>
              <pre className="font-mono text-xs leading-relaxed text-slate-200 overflow-x-auto">
                <code>{`{
  "amount": 1450.00,
  "currency": "BDT",
  "merchantOrderRef": "ORD-2026-10042",
  "paymentMethod": "bkash",
  "originDomain": "banglaxpress.store",
  "customer": {
    "name": "Amina Rahman",
    "email": "amina@banglaxpress.store"
  }
}`}</code>
              </pre>
              <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span>Idempotency-Key enforced</span>
                <span className="text-emerald-400 font-mono">201 Created</span>
              </div>
            </div>
          </section>

          {/* 4-Column Architecture Strip */}
          <section className="max-w-7xl mx-auto px-6 pb-20">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 border-t border-slate-200 pt-10">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <KeyRound className="w-5 h-5 text-emerald-700" />
                <h2 className="text-sm font-semibold text-slate-900">Hashed API Credentials</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Cryptographic <code className="font-mono">bxpay_test_</code> and <code className="font-mono">bxpay_live_</code> keys revealed once on issuance, stored only as SHA-256 digests with instant rotation.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <QrCode className="w-5 h-5 text-emerald-700" />
                <h2 className="text-sm font-semibold text-slate-900">Official Channel Registry</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  bKash, Nagad, Rocket, BanglaQR, and Bank Transfer via authorized receiving accounts. Live automatic APIs activate only after credential onboarding.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <Lock className="w-5 h-5 text-emerald-700" />
                <h2 className="text-sm font-semibold text-slate-900">Verified Hosted Checkout</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Expiring tokens on <code className="font-mono">checkout.banglaxpress.store</code> with TrxID duplicate protection and independent verification rules.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2.5">
                <Webhook className="w-5 h-5 text-emerald-700" />
                <h2 className="text-sm font-semibold text-slate-900">Signed Webhook Engine</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  HMAC-SHA256 delivery with exponential backoff retries, secret rotation, SSRF guard, and automated reconciliation exports.
                </p>
              </div>
            </div>
          </section>
        </main>
      )}

      <footer className="bg-white border-t border-slate-200 py-5 px-6 print:hidden">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <span>BanglaXpress PAY · banglaxpress.store · support@banglaxpress.store</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate('/docs')} className="hover:text-slate-900">
              docs.banglaxpress.store
            </button>
            <button onClick={() => navigate('/merchant')} className="hover:text-slate-900">
              pay.banglaxpress.store
            </button>
            <button onClick={() => navigate('/admin')} className="hover:text-slate-900">
              Admin Console
            </button>
            <a href="/api/downloads/woocommerce-plugin.zip" className="hover:text-slate-900 text-emerald-700 font-medium">
              WooCommerce Plugin (.zip)
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <GatewayShell />
    </AuthProvider>
  );
}
