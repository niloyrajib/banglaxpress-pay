import { createHmac, timingSafeEqual } from 'node:crypto';

export type SupportedPaymentMethod = 'bkash' | 'nagad' | 'rocket' | 'banglaqr' | 'bank_transfer' | string;
export type GatewayEnvironment = 'test' | 'live';

export interface BanglaXpressClientConfig {
  apiKey: string;
  environment?: GatewayEnvironment;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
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
  paymentMethod?: SupportedPaymentMethod;
  description?: string;
  returnUrl: string;
  cancelUrl: string;
  originDomain?: string;
  idempotencyKey?: string;
}

export interface SubmitTransactionParams {
  trxId: string;
  senderPhone?: string;
  submittedAmount: number;
  transactionAt?: string;
  receiptNote?: string;
  receiptDataUrl?: string;
}

export interface RegisterWebhookParams {
  url: string;
  events?: string[];
  maxRetries?: number;
}

export interface PaymentResponse {
  id: string;
  merchantId: string;
  environment: GatewayEnvironment;
  merchantOrderRef: string;
  amount: string;
  currency: 'BDT';
  status: string;
  verificationStatus: string;
  paymentMethod: string;
  checkoutUrl: string;
  hostedCheckoutUrl: string;
  checkoutSessionToken: string;
  receivingAccount: {
    id: string;
    displayName: string;
    accountNumber: string;
    accountType: string;
  } | null;
  expiresAt: string;
  createdAt: string;
}

export class BanglaXpressApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId?: string;

  constructor(message: string, status: number, code: string, correlationId?: string) {
    super(message);
    this.name = 'BanglaXpressApiError';
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

export class BanglaXpress {
  static readonly DEFAULT_API_BASE = 'https://api.banglaxpress.store/v1';
  static readonly DEFAULT_CHECKOUT_BASE = 'https://checkout.banglaxpress.store';

  private readonly apiKey: string;
  private readonly environment: GatewayEnvironment;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  readonly payments: {
    create: (params: CreatePaymentParams) => Promise<PaymentResponse>;
    retrieve: (paymentId: string) => Promise<Record<string, unknown>>;
    status: (paymentId: string) => Promise<Record<string, unknown>>;
    submit: (paymentId: string, params: SubmitTransactionParams) => Promise<Record<string, unknown>>;
    cancel: (paymentId: string) => Promise<Record<string, unknown>>;
    refund: (paymentId: string, params: { amount?: number; reason: string }) => Promise<Record<string, unknown>>;
    list: (params?: {
      page?: number;
      limit?: number;
      status?: string;
      paymentMethod?: string;
      merchantOrderRef?: string;
    }) => Promise<{ data: Array<Record<string, unknown>>; pagination: Record<string, unknown> }>;
  };

  readonly paymentMethods: {
    list: () => Promise<{ environment: GatewayEnvironment; data: Array<Record<string, unknown>> }>;
  };

  readonly webhooks: {
    list: () => Promise<{ data: Array<Record<string, unknown>> }>;
    create: (params: RegisterWebhookParams) => Promise<Record<string, unknown>>;
    delete: (webhookId: string) => Promise<{ deleted: boolean; id: string }>;
  };

  constructor(config: BanglaXpressClientConfig) {
    if (!config.apiKey || (!config.apiKey.startsWith('bxpay_test_') && !config.apiKey.startsWith('bxpay_live_'))) {
      throw new Error('Valid BanglaXpress PAY API key (bxpay_test_... or bxpay_live_...) is required.');
    }
    const inferredEnv: GatewayEnvironment = config.apiKey.startsWith('bxpay_live_') ? 'live' : 'test';
    const env = config.environment ?? inferredEnv;
    if (env === 'live' && config.apiKey.startsWith('bxpay_test_')) {
      throw new Error('Test API key cannot be used in live environment.');
    }

    this.apiKey = config.apiKey;
    this.environment = env;
    this.baseUrl = (config.baseUrl || BanglaXpress.DEFAULT_API_BASE).replace(/\/$/, '');
    this.timeoutMs = Math.max(3000, config.timeoutMs ?? 15000);
    this.maxRetries = Math.max(0, Math.min(5, config.maxRetries ?? 2));

    this.payments = {
      create: (params) => {
        const { idempotencyKey, ...payload } = params;
        const headers: Record<string, string> = {};
        if (idempotencyKey) {
          headers['Idempotency-Key'] = idempotencyKey;
        } else if (params.merchantOrderRef) {
          headers['Idempotency-Key'] = `bxpay_node_${params.merchantOrderRef}`;
        }
        return this.request<PaymentResponse>('POST', '/payments', payload, headers);
      },
      retrieve: (paymentId) => this.request('GET', `/payments/${encodeURIComponent(paymentId)}`),
      status: (paymentId) => this.request('GET', `/payments/${encodeURIComponent(paymentId)}/status`),
      submit: (paymentId, params) =>
        this.request('POST', `/payments/${encodeURIComponent(paymentId)}/submit`, params),
      cancel: (paymentId) => this.request('POST', `/payments/${encodeURIComponent(paymentId)}/cancel`),
      refund: (paymentId, params) =>
        this.request('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, params),
      list: (params) => {
        const qs = new URLSearchParams();
        if (params?.page) qs.set('page', String(params.page));
        if (params?.limit) qs.set('limit', String(params.limit));
        if (params?.status) qs.set('status', params.status);
        if (params?.paymentMethod) qs.set('paymentMethod', params.paymentMethod);
        if (params?.merchantOrderRef) qs.set('merchantOrderRef', params.merchantOrderRef);
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        return this.request('GET', `/payments${suffix}`);
      },
    };

    this.paymentMethods = {
      list: () => this.request('GET', '/payment-methods'),
    };

    this.webhooks = {
      list: () => this.request('GET', '/webhooks'),
      create: (params) => this.request('POST', '/webhooks', params),
      delete: (webhookId) => this.request('DELETE', `/webhooks/${encodeURIComponent(webhookId)}`),
    };
  }

  static verifyWebhookSignature(
    secret: string,
    signatureHeader: string,
    rawBody: string,
    toleranceSeconds = 300
  ): { valid: boolean; reason?: string } {
    if (!secret || !signatureHeader) {
      return { valid: false, reason: 'Missing webhook secret or signature header.' };
    }
    const parts = Object.fromEntries(
      signatureHeader.split(',').map((kv) => {
        const idx = kv.indexOf('=');
        return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : [kv, ''];
      })
    );
    const ts = Number(parts.t);
    const v1 = parts.v1;
    if (!Number.isFinite(ts) || !v1) {
      return { valid: false, reason: 'Malformed signature header.' };
    }
    if (Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSeconds) {
      return { valid: false, reason: 'Webhook timestamp outside tolerance window.' };
    }
    const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`, 'utf8').digest('hex');
    const actualBuf = Buffer.from(v1, 'hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: false, reason: 'Signature mismatch.' };
    }
    return { valid: true };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const canRetry = method === 'GET' || Boolean(extraHeaders?.['Idempotency-Key']);
    let attempt = 0;

    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            'User-Agent': 'BanglaXpress-Node-SDK/1.2.0',
            ...(extraHeaders || {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        const data = (await res.json().catch(() => ({}))) as any;
        if (res.ok) {
          return data as T;
        }

        if (canRetry && [429, 500, 502, 503, 504].includes(res.status) && attempt < this.maxRetries) {
          attempt += 1;
          await new Promise((r) => setTimeout(r, 250 * 2 ** (attempt - 1)));
          continue;
        }

        throw new BanglaXpressApiError(
          data?.error?.message || `BanglaXpress PAY API error (${res.status})`,
          res.status,
          data?.error?.code || 'api_error',
          data?.error?.correlationId
        );
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof BanglaXpressApiError) throw err;
        if (canRetry && attempt < this.maxRetries) {
          attempt += 1;
          await new Promise((r) => setTimeout(r, 250 * 2 ** (attempt - 1)));
          continue;
        }
        throw new BanglaXpressApiError(
          err instanceof Error ? err.message : 'Network failure contacting BanglaXpress PAY API',
          0,
          'network_error'
        );
      }
    }
  }
}

// Backward-compatible export wrapper
export class BanglaXpressPayClient extends BanglaXpress {
  createPayment(params: CreatePaymentParams) {
    return this.payments.create(params);
  }
  getPayment(paymentId: string) {
    return this.payments.retrieve(paymentId);
  }
  getPaymentStatus(paymentId: string) {
    return this.payments.status(paymentId);
  }
  submitTransaction(paymentId: string, params: SubmitTransactionParams) {
    return this.payments.submit(paymentId, params);
  }
  cancelPayment(paymentId: string) {
    return this.payments.cancel(paymentId);
  }
  refundPayment(paymentId: string, params: { amount?: number; reason: string }) {
    return this.payments.refund(paymentId, params);
  }
  listPayments(params?: { status?: string; paymentMethod?: string; limit?: number }) {
    return this.payments.list(params);
  }
  registerWebhook(params: RegisterWebhookParams) {
    return this.webhooks.create(params);
  }
}
