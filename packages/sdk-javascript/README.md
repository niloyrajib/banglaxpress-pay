# @banglaxpress/checkout

Browser JavaScript SDK for integrating **BanglaXpress PAY** (`https://checkout.banglaxpress.store`) safely without ever exposing secret API keys in client code.

## Usage

```ts
import {
  initializeCheckoutSession,
  redirectToBanglaXpressCheckout,
  pollPaymentStatusFromBackend,
} from '@banglaxpress/checkout';

// 1. Call your backend endpoint to obtain checkoutUrl
const session = await initializeCheckoutSession('/api/orders/create-payment', {
  orderId: 'ORDER-1001',
  paymentMethod: 'bkash',
});

// 2. Redirect to hosted checkout
redirectToBanglaXpressCheckout({
  checkoutUrl: session.hostedCheckoutUrl || session.checkoutUrl,
});
```
