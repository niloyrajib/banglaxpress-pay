<?php

declare(strict_types=1);

namespace BanglaXpress\Pay\Tests;

use BanglaXpress\Pay\Client;
use PHPUnit\Framework\TestCase;

final class ClientTest extends TestCase
{
    public function testClientValidatesEnvironmentAndBuildsCheckoutUrl(): void
    {
        $client = new Client([
            'api_key' => 'bxpay_test_1234567890abcdef',
            'environment' => 'test',
        ]);

        $this->assertSame('test', $client->getEnvironment());
        $this->assertSame(
            'https://checkout.banglaxpress.store/checkout/cs_tok_abc',
            $client->buildHostedCheckoutUrl('cs_tok_abc')
        );
    }

    public function testRejectsTestKeyInLiveEnvironment(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new Client([
            'api_key' => 'bxpay_test_1234567890abcdef',
            'environment' => 'live',
        ]);
    }

    public function testWebhookSignatureVerification(): void
    {
        $secret = 'whsec_test_secret_key';
        $ts = time();
        $body = '{"id":"whevt_1","type":"payment.succeeded"}';
        $digest = hash_hmac('sha256', $ts . '.' . $body, $secret);
        $header = 't=' . $ts . ',v1=' . $digest;

        $this->assertTrue(Client::verifyWebhookSignature($secret, $header, $body));
        $this->assertFalse(Client::verifyWebhookSignature($secret, $header, $body . 'tampered'));
    }
}
