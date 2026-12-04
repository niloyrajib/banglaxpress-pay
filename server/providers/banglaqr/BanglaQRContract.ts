import { BanglaQRAcquiringRequirement } from '../../../packages/shared-types/src/index.ts';

export const BANGLAQR_REGULATORY_CONTRACT = {
  standard: 'Bangladesh Bank BanglaQR (EMVCo Merchant-Presented QR Specification)',
  adapterCode: 'banglaqr',
  version: '1.0.0',
  liveActivationAllowed: false,
  sandboxPolicy:
    'Sandbox mode generates deterministic test-only EMVCo-formatted simulation payloads clearly marked SANDBOX SIMULATION. Never label sandbox payloads as official live BanglaQR instruments.',
  acquiringRequirements: [
    {
      key: 'acquiring_institution_name',
      label: 'Authorized Acquiring Bank / PSP / MFS Institution',
      requiredForLive: true,
      description: 'Bangladesh Bank licensed bank, PSO, or PSP acting as acquiring institution for BanglaQR.',
    },
    {
      key: 'acquirer_merchant_id',
      label: 'Acquirer Merchant ID (MID) & Sub-Merchant ID',
      requiredForLive: true,
      description: 'Formal merchant onboarding approval and assigned BanglaQR Merchant Identifier.',
    },
    {
      key: 'qr_issuance_spec',
      label: 'Dynamic QR Issuance API Specification',
      requiredForLive: true,
      description: 'Authorized acquirer API specification for generating signed dynamic BanglaQR payloads.',
    },
    {
      key: 'transaction_inquiry_api',
      label: 'Transaction Inquiry & Status Verification API',
      requiredForLive: true,
      description: 'Server-to-server transaction verification endpoint with mutual TLS or signed assertions.',
    },
    {
      key: 'payment_confirmation_webhook',
      label: 'Payment Confirmation & Callback Verification Spec',
      requiredForLive: true,
      description: 'Cryptographic signature verification keys for acquirer payment confirmation callbacks.',
    },
    {
      key: 'settlement_reconciliation_spec',
      label: 'Settlement & Reconciliation File Specification',
      requiredForLive: true,
      description: 'Daily settlement cycle, T+1/T+2 clearing schedule, and NPSB/BanglaQR reconciliation format.',
    },
  ] satisfies BanglaQRAcquiringRequirement[],
};

function formatTlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

// Builds a clearly labeled SANDBOX SIMULATION EMVCo-structured payload for test workflows.
// Live production BanglaQR payloads must come exclusively from an authorized acquiring institution API.
export function buildBanglaQRSandboxPayload(params: {
  paymentId: string;
  merchantId: string;
  merchantName: string;
  merchantOrderRef: string;
  amountDecimal: string;
}): string {
  const sanitizedName = params.merchantName.replace(/[^a-zA-Z0-9 ]/g, '').slice(0, 25) || 'BANGLAXPRESS TEST';
  const payloadFormat = formatTlv('00', '01');
  const initiationMethod = formatTlv('01', '12'); // Dynamic QR
  const sandboxNotice = formatTlv('26', formatTlv('00', 'BD.TEST.SANDBOX') + formatTlv('01', params.merchantId));
  const mcc = formatTlv('52', '5999');
  const currencyNumericBDT = formatTlv('53', '050'); // ISO 4217 BDT = 050
  const amount = formatTlv('54', params.amountDecimal);
  const country = formatTlv('58', 'BD');
  const name = formatTlv('59', sanitizedName);
  const city = formatTlv('60', 'Dhaka');
  const additional = formatTlv('62', formatTlv('01', params.merchantOrderRef.slice(0, 25)) + formatTlv('05', params.paymentId.slice(0, 25)));
  const unsigned = `${payloadFormat}${initiationMethod}${sandboxNotice}${mcc}${currencyNumericBDT}${amount}${country}${name}${city}${additional}6304`;
  // Deterministic sandbox CRC placeholder (non-live test signature)
  let crc = 0xffff;
  for (let i = 0; i < unsigned.length; i++) {
    crc ^= unsigned.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return `${unsigned}${crc.toString(16).toUpperCase().padStart(4, '0')}`;
}
