export interface CheckoutSessionInitRequest {
  orderId: string;
  paymentMethod?: string;
  customerName?: string;
  customerEmail?: string;
  [key: string]: unknown;
}

export interface CheckoutSessionInitResponse {
  paymentId: string;
  checkoutUrl: string;
  hostedCheckoutUrl?: string;
  checkoutSessionToken?: string;
}

export interface CheckoutRedirectOptions {
  checkoutUrl: string;
}

export interface HostedSessionStatus {
  id: string;
  merchantOrderRef?: string;
  status: string;
  verificationStatus: string;
  amount: string;
  currency: string;
}

/**
 * Calls your own secure backend endpoint (which holds the bxpay_ secret key)
 * to create a payment session and receive the checkoutUrl.
 * Never store or pass bxpay_test_ or bxpay_live_ keys in browser JavaScript.
 */
export async function initializeCheckoutSession(
  merchantBackendEndpoint: string,
  payload: CheckoutSessionInitRequest
): Promise<CheckoutSessionInitResponse> {
  const res = await fetch(merchantBackendEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as CheckoutSessionInitResponse & { error?: string };
  if (!res.ok || (!data.checkoutUrl && !data.hostedCheckoutUrl)) {
    throw new Error(data.error || 'Failed to initialize BanglaXpress PAY checkout session.');
  }
  return data;
}

export function redirectToBanglaXpressCheckout(options: CheckoutRedirectOptions): void {
  if (!options.checkoutUrl) {
    throw new Error('checkoutUrl returned by server-side BanglaXpress PAY API is required.');
  }
  window.location.assign(options.checkoutUrl);
}

export function handleCheckoutReturn(search = window.location.search): {
  paymentId: string | null;
  statusHint: string | null;
  trxId: string | null;
} {
  const params = new URLSearchParams(search);
  return {
    paymentId: params.get('paymentId') || params.get('payment_id'),
    statusHint: params.get('status'),
    trxId: params.get('trxId'),
  };
}

export async function pollPaymentStatusFromBackend(
  backendStatusUrl: string,
  options?: { intervalMs?: number; timeoutMs?: number }
): Promise<HostedSessionStatus> {
  const interval = options?.intervalMs ?? 3000;
  const deadline = Date.now() + (options?.timeoutMs ?? 60000);
  while (Date.now() < deadline) {
    const res = await fetch(backendStatusUrl);
    if (res.ok) {
      const data = (await res.json()) as HostedSessionStatus;
      if (['succeeded', 'failed', 'cancelled', 'expired'].includes(data.status)) {
        return data;
      }
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('Timed out waiting for server-side payment verification.');
}
