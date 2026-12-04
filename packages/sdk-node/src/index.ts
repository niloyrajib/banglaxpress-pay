export interface BanglaXpressClientConfig {
  apiKey: string;
  baseUrl?: string;
}

export interface CreatePaymentParams {
  amount: number;
  currency: 'BDT';
  merchantOrderRef: string;
  customer: {
    name: string;
    email: string;
    phone?: string;
  };
  paymentMethod?: 'banglaqr';
  description?: string;
  returnUrl: string;
  cancelUrl: string;
  originDomain?: string;
  idempotencyKey?: string;
}

export class BanglaXpressPayClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: BanglaXpressClientConfig) {
    if (!config.apiKey || (!config.apiKey.startsWith('bxpay_test_') && !config.apiKey.startsWith('bxpay_live_'))) {
      throw new Error('Valid BanglaXpress PAY API key (bxpay_test_... or bxpay_live_...) is required.');
    }
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl || 'https://api.banglaxpress.com/v1').replace(/\/$/, '');
  }

  private async request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
        ...(extraHeaders || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `BanglaXpress PAY API error (${res.status})`);
    }
    return data as T;
  }

  createPayment(params: CreatePaymentParams) {
    const { idempotencyKey, ...payload } = params;
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    return this.request('POST', '/payments', payload, headers);
  }

  getPayment(paymentId: string) {
    return this.request('GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  getPaymentStatus(paymentId: string) {
    return this.request('GET', `/payments/${encodeURIComponent(paymentId)}/status`);
  }

  cancelPayment(paymentId: string) {
    return this.request('POST', `/payments/${encodeURIComponent(paymentId)}/cancel`);
  }

  refundPayment(paymentId: string, params: { amount?: number; reason: string }) {
    return this.request('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, params);
  }

  listTransactions() {
    return this.request('GET', '/transactions');
  }
}
