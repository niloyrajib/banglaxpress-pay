import { PaymentProviderAdapter } from '../interfaces/PaymentProviderAdapter.ts';
import { BanglaQRAdapter } from '../banglaqr/BanglaQRAdapter.ts';
import { BkashAdapter } from '../channels/bkash/BkashAdapter.ts';
import { NagadAdapter } from '../channels/nagad/NagadAdapter.ts';
import { RocketAdapter } from '../channels/rocket/RocketAdapter.ts';
import { ManualPaymentAdapter } from '../channels/manual/ManualPaymentAdapter.ts';

export interface ProviderChannelReadiness {
  code: string;
  displayName: string;
  category: string;
  liveModeStatus: 'NOT_CONFIGURED' | 'SANDBOX_ONLY' | 'MANUAL_WORKFLOW' | 'CONFIGURED';
  sandboxAvailable: boolean;
  liveAutomaticApiConfigured: boolean;
  inquiryContract: string;
  requiredEnvVars: string[];
}

class ProviderRegistry {
  private adapters = new Map<string, PaymentProviderAdapter>();

  constructor() {
    this.register(new BanglaQRAdapter());
    this.register(new BkashAdapter());
    this.register(new NagadAdapter());
    this.register(new RocketAdapter());
    this.register(new ManualPaymentAdapter('bank_transfer', 'Manual Bank Transfer', 'bank'));
  }

  register(adapter: PaymentProviderAdapter): void {
    this.adapters.set(adapter.code, adapter);
  }

  get(code: string): PaymentProviderAdapter | undefined {
    return this.adapters.get(code);
  }

  getOrCreateManualFallback(code: string, displayName?: string): PaymentProviderAdapter {
    const existing = this.adapters.get(code);
    if (existing) return existing;
    const custom = new ManualPaymentAdapter(code, displayName || code.toUpperCase(), 'custom');
    this.adapters.set(code, custom);
    return custom;
  }

  list(): Array<{ code: string; displayName: string; category: string; automaticVerificationAvailable: boolean }> {
    return Array.from(this.adapters.values()).map((a) => ({
      code: a.code,
      displayName: a.displayName,
      category: a.category,
      automaticVerificationAvailable: a.automaticVerificationAvailable,
    }));
  }

  listReadiness(): ProviderChannelReadiness[] {
    const envSpecs: Record<string, { vars: string[]; contract: string }> = {
      bkash: {
        vars: ['BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD'],
        contract: 'official_bkash_tokenized_checkout_and_query_pending',
      },
      nagad: {
        vars: ['NAGAD_MERCHANT_ID', 'NAGAD_MERCHANT_PRIVATE_KEY', 'NAGAD_PUBLIC_KEY'],
        contract: 'official_nagad_checkout_and_verify_pending',
      },
      rocket: {
        vars: ['ROCKET_MERCHANT_ID', 'ROCKET_API_KEY'],
        contract: 'official_rocket_merchant_inquiry_pending',
      },
      banglaqr: {
        vars: ['BANGLAQR_ACQUIRER_INSTITUTION', 'BANGLAQR_ACQUIRER_MID'],
        contract: 'acquirer_connected_banglaqr_pending_onboarding',
      },
      bank_transfer: {
        vars: [],
        contract: 'manual_officer_statement_verification',
      },
    };

    return Array.from(this.adapters.values()).map((a) => {
      const spec = envSpecs[a.code] || { vars: [], contract: 'manual_officer_verification' };
      const allVarsPresent =
        spec.vars.length > 0 && spec.vars.every((v) => Boolean(process.env[v] && process.env[v]!.trim().length > 0));
      const liveModeStatus: ProviderChannelReadiness['liveModeStatus'] =
        a.code === 'banglaqr'
          ? allVarsPresent
            ? 'CONFIGURED'
            : 'SANDBOX_ONLY'
          : spec.vars.length === 0
          ? 'MANUAL_WORKFLOW'
          : allVarsPresent
          ? 'CONFIGURED'
          : 'NOT_CONFIGURED';

      return {
        code: a.code,
        displayName: a.displayName,
        category: a.category,
        liveModeStatus,
        sandboxAvailable: true,
        liveAutomaticApiConfigured: allVarsPresent,
        inquiryContract: spec.contract,
        requiredEnvVars: spec.vars,
      };
    });
  }
}

export const providerRegistry = new ProviderRegistry();
