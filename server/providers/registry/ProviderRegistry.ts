import { PaymentProviderAdapter } from '../interfaces/PaymentProviderAdapter.ts';
import { BanglaQRAdapter } from '../banglaqr/BanglaQRAdapter.ts';

class ProviderRegistry {
  private adapters = new Map<string, PaymentProviderAdapter>();

  constructor() {
    this.register(new BanglaQRAdapter());
  }

  register(adapter: PaymentProviderAdapter): void {
    this.adapters.set(adapter.code, adapter);
  }

  get(code: string): PaymentProviderAdapter | undefined {
    return this.adapters.get(code);
  }

  list(): Array<{ code: string; displayName: string; category: string }> {
    return Array.from(this.adapters.values()).map((a) => ({
      code: a.code,
      displayName: a.displayName,
      category: a.category,
    }));
  }
}

export const providerRegistry = new ProviderRegistry();
