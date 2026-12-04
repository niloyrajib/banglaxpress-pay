import { CheckCircle2, Clock, AlertTriangle, XCircle, RotateCcw, SearchCheck } from 'lucide-react';

export function StatusText({ status, simulated }: { status: string; simulated?: boolean }) {
  const s = status.toLowerCase();

  let colorClass = 'text-slate-700';
  let Icon = Clock;

  if (
    s === 'succeeded' ||
    s === 'active' ||
    s === 'delivered' ||
    s === 'matched' ||
    s === 'verified' ||
    s === 'approved' ||
    s === 'passed' ||
    s === 'enabled' ||
    s === 'configured' ||
    s === 'completed'
  ) {
    colorClass = 'text-emerald-700';
    Icon = CheckCircle2;
  } else if (s === 'submitted' || s === 'verifying' || s === 'under_review' || s === 'manual_workflow') {
    colorClass = 'text-blue-700';
    Icon = SearchCheck;
  } else if (
    s === 'pending' ||
    s === 'processing' ||
    s === 'open' ||
    s === 'sandbox_only' ||
    s === 'pending_acquirer' ||
    s === 'inconclusive' ||
    s === 'claimed' ||
    s === 'not_configured'
  ) {
    colorClass = 'text-amber-700';
    Icon = Clock;
  } else if (s === 'refunded' || s === 'partially_refunded') {
    colorClass = 'text-slate-800';
    Icon = RotateCcw;
  } else if (
    s === 'failed' ||
    s === 'revoked' ||
    s === 'suspended' ||
    s === 'discrepancy' ||
    s === 'rejected'
  ) {
    colorClass = 'text-red-700';
    Icon = XCircle;
  } else if (s === 'cancelled' || s === 'expired' || s === 'disabled' || s === 'released') {
    colorClass = 'text-slate-500';
    Icon = AlertTriangle;
  }

  const label = s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
      {simulated ? (
        <>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span className="text-slate-500 font-normal">Simulated</span>
        </>
      ) : null}
    </span>
  );
}
