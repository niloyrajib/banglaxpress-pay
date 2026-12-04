# banglaxpress/banglaxpress-php

Official PHP 8.1+ SDK for **BanglaXpress PAY** (`https://api.banglaxpress.store`).

## Installation

```bash
composer require banglaxpress/banglaxpress-php
```

## Quick Start

```php
<?php
require 'vendor/autoload.php';

$gateway = new BanglaXpress\Pay\Client([
    'api_key' => $_ENV['BXPAY_SECRET_KEY'], // bxpay_test_... or bxpay_live_...
    'environment' => 'test',
]);

$payment = $gateway->payments->create([
    'amount' => 1500,
    'currency' => 'BDT',
    'merchantOrderRef' => 'ORDER-1001',
    'paymentMethod' => 'bkash',
    'customer' => [
        'name' => 'Customer Name',
        'email' => 'customer@example.com',
    ],
    'returnUrl' => 'https://banglaxpress.store/success',
    'cancelUrl' => 'https://banglaxpress.store/cancel',
]);

header('Location: ' . $payment->hostedCheckoutUrl);
```

## Webhook Signature Verification

```php
$rawBody = file_get_contents('php://input');
$sig = $_SERVER['HTTP_X_BANGLAXPRESS_SIGNATURE'] ?? '';

if (!\BanglaXpress\Pay\Client::verifyWebhookSignature($_ENV['BXPAY_WEBHOOK_SECRET'], $sig, $rawBody)) {
    http_response_code(401);
    exit('Invalid signature');
}
```
