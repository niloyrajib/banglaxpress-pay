export interface CheckoutRedirectOptions {
  checkoutUrl: string;
}

export function redirectToBanglaXpressCheckout(options: CheckoutRedirectOptions): void {
  if (!options.checkoutUrl) {
    throw new Error('checkoutUrl returned by server-side BanglaXpress PAY API is required.');
  }
  window.location.assign(options.checkoutUrl);
}
