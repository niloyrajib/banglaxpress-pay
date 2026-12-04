# @banglaxpress/pay

Official Node.js 20+ TypeScript & ESM SDK for **BanglaXpress PAY** (`https://api.banglaxpress.store`).

## Installation

```bash
npm install @banglaxpress/pay
```

## Quick Start

```ts
import { BanglaXpress } from '@banglaxpress/pay';

const bxpay = new BanglaXpress({
  apiKey: process.env.BXPAY_SECRET_KEY!,
  environment: 'test',
});

const payment = await bxpay.payments.create({
  amount: 1500,
  currency: 'BDT',
  merchantOrderRef: 'ORDER-1001',
  paymentMethod: 'bkash',
  customer: {
    name: 'Customer Name',
    email: 'customer@example.com',
  },
  returnUrl: 'https://banglaxpress.store/success',
  cancelUrl: 'https://banglaxpress.store/cancel',
});

console.log(payment.hostedCheckoutUrl);
```
