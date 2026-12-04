<?php

declare(strict_types=1);

namespace BanglaXpress\Pay;

use ArrayObject;

/**
 * Dynamic response container supporting both object property access ($payment->checkoutUrl)
 * and associative array access ($payment['checkoutUrl']).
 */
class ApiResource extends ArrayObject
{
    public function __construct(array $data = [])
    {
        parent::__construct($data, ArrayObject::ARRAY_AS_PROPS);
    }

    public function __get(string $name): mixed
    {
        return $this[$name] ?? null;
    }

    public function toArray(): array
    {
        return $this->getArrayCopy();
    }
}

class PaymentsResource
{
    public function __construct(private Client $client)
    {
    }

    public function create(array $payload, ?string $idempotencyKey = null): ApiResource
    {
        $headers = [];
        if ($idempotencyKey !== null && $idempotencyKey !== '') {
            $headers[] = 'Idempotency-Key: ' . $idempotencyKey;
        } elseif (!empty($payload['merchantOrderRef'])) {
            $headers[] = 'Idempotency-Key: bxpay_php_' . sha1((string) $payload['merchantOrderRef']);
        }
        $res = $this->client->request('POST', '/payments', $payload, $headers);
        return new ApiResource($res);
    }

    public function retrieve(string $paymentId): ApiResource
    {
        return new ApiResource($this->client->request('GET', '/payments/' . rawurlencode($paymentId)));
    }

    public function status(string $paymentId): ApiResource
    {
        return new ApiResource($this->client->request('GET', '/payments/' . rawurlencode($paymentId) . '/status'));
    }

    public function submit(string $paymentId, array $payload): ApiResource
    {
        return new ApiResource($this->client->request('POST', '/payments/' . rawurlencode($paymentId) . '/submit', $payload));
    }

    public function cancel(string $paymentId): ApiResource
    {
        return new ApiResource($this->client->request('POST', '/payments/' . rawurlencode($paymentId) . '/cancel'));
    }

    public function list(array $query = []): ApiResource
    {
        $qs = !empty($query) ? '?' . http_build_query($query) : '';
        return new ApiResource($this->client->request('GET', '/payments' . $qs));
    }
}

class PaymentMethodsResource
{
    public function __construct(private Client $client)
    {
    }

    public function list(): ApiResource
    {
        return new ApiResource($this->client->request('GET', '/payment-methods'));
    }
}

class WebhooksResource
{
    public function __construct(private Client $client)
    {
    }

    public function list(): ApiResource
    {
        return new ApiResource($this->client->request('GET', '/webhooks'));
    }

    public function create(array $payload): ApiResource
    {
        return new ApiResource($this->client->request('POST', '/webhooks', $payload));
    }

    public function delete(string $webhookId): ApiResource
    {
        return new ApiResource($this->client->request('DELETE', '/webhooks/' . rawurlencode($webhookId)));
    }
}

class Client
{
    public const DEFAULT_API_BASE = 'https://api.banglaxpress.store/v1';
    public const DEFAULT_CHECKOUT_BASE = 'https://checkout.banglaxpress.store';

    public PaymentsResource $payments;
    public PaymentMethodsResource $paymentMethods;
    public WebhooksResource $webhooks;

    private string $apiKey;
    private string $environment;
    private string $baseUrl;
    private string $checkoutBaseUrl;
    private int $timeoutSeconds;
    private int $maxRetries;

    /**
     * @param array{api_key?: string, environment?: string, base_url?: string, checkout_base_url?: string, timeout?: int, max_retries?: int}|string $configOrKey
     */
    public function __construct(array|string $configOrKey, ?string $legacyBaseUrl = null)
    {
        if (is_string($configOrKey)) {
            $config = [
                'api_key' => $configOrKey,
                'base_url' => $legacyBaseUrl ?? self::DEFAULT_API_BASE,
            ];
        } else {
            $config = $configOrKey;
        }

        $apiKey = trim((string) ($config['api_key'] ?? ''));
        if ($apiKey === '' || (!str_starts_with($apiKey, 'bxpay_test_') && !str_starts_with($apiKey, 'bxpay_live_'))) {
            throw new \InvalidArgumentException('Valid BanglaXpress PAY secret key (bxpay_test_... or bxpay_live_...) is required.');
        }

        $inferredEnv = str_starts_with($apiKey, 'bxpay_live_') ? 'live' : 'test';
        $this->environment = ($config['environment'] ?? $inferredEnv) === 'live' ? 'live' : 'test';
        if ($this->environment === 'live' && str_starts_with($apiKey, 'bxpay_test_')) {
            throw new \InvalidArgumentException('Test API key cannot be used when environment is set to live.');
        }

        $this->apiKey = $apiKey;
        $this->baseUrl = rtrim((string) ($config['base_url'] ?? self::DEFAULT_API_BASE), '/');
        $this->checkoutBaseUrl = rtrim((string) ($config['checkout_base_url'] ?? self::DEFAULT_CHECKOUT_BASE), '/');
        $this->timeoutSeconds = max(3, (int) ($config['timeout'] ?? 15));
        $this->maxRetries = max(0, min(5, (int) ($config['max_retries'] ?? 2)));

        $this->payments = new PaymentsResource($this);
        $this->paymentMethods = new PaymentMethodsResource($this);
        $this->webhooks = new WebhooksResource($this);
    }

    public function getEnvironment(): string
    {
        return $this->environment;
    }

    public function buildHostedCheckoutUrl(string $token): string
    {
        return $this->checkoutBaseUrl . '/checkout/' . rawurlencode($token);
    }

    public static function verifyWebhookSignature(
        string $secret,
        string $signatureHeader,
        string $rawBody,
        int $toleranceSeconds = 300
    ): bool {
        if ($secret === '' || $signatureHeader === '') {
            return false;
        }
        $parts = [];
        foreach (explode(',', $signatureHeader) as $pair) {
            $kv = explode('=', trim($pair), 2);
            if (count($kv) === 2) {
                $parts[trim($kv[0])] = trim($kv[1]);
            }
        }
        if (empty($parts['t']) || empty($parts['v1']) || !ctype_digit((string) $parts['t'])) {
            return false;
        }
        $ts = (int) $parts['t'];
        if (abs(time() - $ts) > $toleranceSeconds) {
            return false;
        }
        $expected = hash_hmac('sha256', $ts . '.' . $rawBody, $secret);
        return hash_equals($expected, $parts['v1']);
    }

    public function request(string $method, string $path, ?array $payload = null, array $extraHeaders = []): array
    {
        $headers = array_merge([
            'Content-Type: application/json',
            'Accept: application/json',
            'Authorization: Bearer ' . $this->apiKey,
            'User-Agent: BanglaXpress-PHP-SDK/1.2.0',
        ], $extraHeaders);

        $attempt = 0;
        $lastError = null;
        $canRetry = $method === 'GET' || array_any_idempotency($extraHeaders);

        while ($attempt <= $this->maxRetries) {
            $ch = curl_init($this->baseUrl . $path);
            curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
            curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);
            curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
            curl_setopt($ch, CURLOPT_TIMEOUT, $this->timeoutSeconds);
            curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, min(5, $this->timeoutSeconds));

            if ($payload !== null) {
                curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));
            }

            $raw = curl_exec($ch);
            $errno = curl_errno($ch);
            $errMsg = curl_error($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);

            if ($errno !== 0) {
                $lastError = new ApiException('Network error: ' . $errMsg, 0, 'network_error');
                if ($canRetry && $attempt < $this->maxRetries) {
                    $attempt++;
                    usleep((int) (250000 * (2 ** ($attempt - 1))));
                    continue;
                }
                throw $lastError;
            }

            $decoded = json_decode($raw ?: '{}', true);
            if (!is_array($decoded)) {
                $decoded = [];
            }

            if ($status >= 200 && $status < 300) {
                if (isset($decoded['checkoutSessionToken']) && !isset($decoded['hostedCheckoutUrl'])) {
                    $decoded['hostedCheckoutUrl'] = $this->buildHostedCheckoutUrl((string) $decoded['checkoutSessionToken']);
                }
                return $decoded;
            }

            if ($canRetry && in_array($status, [429, 500, 502, 503, 504], true) && $attempt < $this->maxRetries) {
                $attempt++;
                usleep((int) (250000 * (2 ** ($attempt - 1))));
                continue;
            }

            $err = $decoded['error'] ?? [];
            $msg = is_array($err) && isset($err['message']) ? (string) $err['message'] : 'BanglaXpress PAY API error (' . $status . ')';
            $code = is_array($err) && isset($err['code']) ? (string) $err['code'] : 'api_error';
            $corId = is_array($err) && isset($err['correlationId']) ? (string) $err['correlationId'] : null;
            throw new ApiException($msg, $status, $code, $corId, $decoded);
        }

        throw $lastError ?? new ApiException('Request failed after retries.');
    }
}

function array_any_idempotency(array $headers): bool
{
    foreach ($headers as $h) {
        if (stripos($h, 'Idempotency-Key:') === 0) {
            return true;
        }
    }
    return false;
}
