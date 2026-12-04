<?php

defined('ABSPATH') || exit;

class WC_Gateway_BanglaXpress extends WC_Payment_Gateway
{
    public string $environment;
    public string $test_api_key;
    public string $live_api_key;
    public string $webhook_secret;
    public string $default_method;
    public bool $debug_mode;

    public function __construct()
    {
        $this->id                 = 'banglaxpress_pay';
        $this->icon               = '';
        $this->has_fields         = true;
        $this->method_title       = __('BanglaXpress PAY', 'banglaxpress-pay');
        $this->method_description = sprintf(
            __('Accept bKash, Nagad, Rocket, BanglaQR, and Bank Transfer via BanglaXpress PAY hosted checkout (%s). Orders are confirmed only after server-verified payment.', 'banglaxpress-pay'),
            BXPAY_WC_CHECKOUT_BASE
        );
        $this->supports           = ['products'];

        $this->init_form_fields();
        $this->init_settings();

        $this->enabled        = $this->get_option('enabled', 'no');
        $this->title          = $this->get_option('title', __('BanglaXpress PAY (bKash / Nagad / Rocket / BanglaQR)', 'banglaxpress-pay'));
        $this->description    = $this->get_option('description', __('Pay directly to our authorized account via hosted checkout with instant TrxID verification.', 'banglaxpress-pay'));
        $this->environment    = $this->get_option('environment', 'test') === 'live' ? 'live' : 'test';
        $this->test_api_key   = (string) $this->get_option('test_api_key', '');
        $this->live_api_key   = (string) $this->get_option('live_api_key', '');
        $this->webhook_secret = (string) $this->get_option('webhook_secret', '');
        $this->default_method = (string) $this->get_option('default_method', 'bkash');
        $this->debug_mode     = $this->get_option('debug_mode', 'no') === 'yes';

        add_action('woocommerce_update_options_payment_gateways_' . $this->id, [$this, 'process_admin_options']);
        add_action('woocommerce_api_wc_gateway_banglaxpress', [$this, 'handle_webhook']);
        add_action('woocommerce_thankyou_' . $this->id, [$this, 'render_thankyou_status']);
    }

    public function init_form_fields(): void
    {
        $webhook_url = WC()->api_request_url('wc_gateway_banglaxpress');
        $this->form_fields = [
            'enabled' => [
                'title'   => __('Enable / Disable', 'banglaxpress-pay'),
                'type'    => 'checkbox',
                'label'   => __('Enable BanglaXpress PAY Gateway', 'banglaxpress-pay'),
                'default' => 'no',
            ],
            'title' => [
                'title'   => __('Checkout Title', 'banglaxpress-pay'),
                'type'    => 'text',
                'default' => __('BanglaXpress PAY (bKash / Nagad / Rocket / BanglaQR)', 'banglaxpress-pay'),
            ],
            'description' => [
                'title'   => __('Customer Description', 'banglaxpress-pay'),
                'type'    => 'textarea',
                'default' => __('Redirect securely to BanglaXpress PAY hosted checkout to pay and submit your TrxID.', 'banglaxpress-pay'),
            ],
            'environment' => [
                'title'   => __('Environment Mode', 'banglaxpress-pay'),
                'type'    => 'select',
                'default' => 'test',
                'options' => [
                    'test' => __('Test / Sandbox Mode', 'banglaxpress-pay'),
                    'live' => __('Live Production Mode', 'banglaxpress-pay'),
                ],
                'description' => __('Keep Test Mode enabled until live receiving accounts and commercial authorization are active.', 'banglaxpress-pay'),
            ],
            'test_api_key' => [
                'title'       => __('Sandbox Secret Key (bxpay_test_...)', 'banglaxpress-pay'),
                'type'        => 'password',
                'description' => __('Never exposed to storefront browsers.', 'banglaxpress-pay'),
            ],
            'live_api_key' => [
                'title'       => __('Live Secret Key (bxpay_live_...)', 'banglaxpress-pay'),
                'type'        => 'password',
                'description' => __('Required only when Live Production Mode is selected.', 'banglaxpress-pay'),
            ],
            'webhook_secret' => [
                'title'       => __('Webhook Signing Secret (whsec_...)', 'banglaxpress-pay'),
                'type'        => 'password',
                'description' => sprintf(
                    __('Configure this Webhook URL in https://pay.banglaxpress.store: %s', 'banglaxpress-pay'),
                    esc_html($webhook_url)
                ),
            ],
            'default_method' => [
                'title'   => __('Default Channel', 'banglaxpress-pay'),
                'type'    => 'select',
                'default' => 'bkash',
                'options' => [
                    'bkash'         => 'bKash',
                    'nagad'         => 'Nagad',
                    'rocket'        => 'Rocket',
                    'banglaqr'      => 'BanglaQR',
                    'bank_transfer' => 'Bank Transfer',
                ],
            ],
            'debug_mode' => [
                'title'   => __('Debug Logging', 'banglaxpress-pay'),
                'type'    => 'checkbox',
                'label'   => __('Write sanitized API and webhook logs to WooCommerce Logs', 'banglaxpress-pay'),
                'default' => 'no',
            ],
        ];
    }

    public function payment_fields(): void
    {
        if ($this->description) {
            echo wpautop(wp_kses_post($this->description));
        }
        $methods = [
            'bkash'         => 'bKash',
            'nagad'         => 'Nagad',
            'rocket'        => 'Rocket',
            'banglaqr'      => 'BanglaQR',
            'bank_transfer' => 'Bank Transfer',
        ];
        echo '<p class="form-row form-row-wide">';
        echo '<label for="bxpay_channel">' . esc_html__('Select Payment Channel', 'banglaxpress-pay') . '</label>';
        echo '<select id="bxpay_channel" name="bxpay_channel" class="select">';
        foreach ($methods as $code => $label) {
            echo '<option value="' . esc_attr($code) . '"' . selected($this->default_method, $code, false) . '>' . esc_html($label) . '</option>';
        }
        echo '</select></p>';
    }

    private function get_active_api_key(): string
    {
        return $this->environment === 'live' ? $this->live_api_key : $this->test_api_key;
    }

    private function log(string $message, string $level = 'info'): void
    {
        if (!$this->debug_mode || !function_exists('wc_get_logger')) {
            return;
        }
        wc_get_logger()->log($level, $message, ['source' => 'banglaxpress-pay']);
    }

    public function process_payment($order_id): array
    {
        $order = wc_get_order($order_id);
        if (!$order) {
            wc_add_notice(__('Order not found.', 'banglaxpress-pay'), 'error');
            return ['result' => 'fail'];
        }

        $api_key = $this->get_active_api_key();
        if (empty($api_key)) {
            wc_add_notice(__('BanglaXpress PAY API credentials are not configured.', 'banglaxpress-pay'), 'error');
            return ['result' => 'fail'];
        }

        $allowed = ['bkash', 'nagad', 'rocket', 'banglaqr', 'bank_transfer'];
        $chosen = isset($_POST['bxpay_channel']) ? sanitize_key(wp_unslash($_POST['bxpay_channel'])) : $this->default_method;
        if (!in_array($chosen, $allowed, true)) {
            $chosen = $this->default_method;
        }

        $site_host = wp_parse_url(home_url(), PHP_URL_HOST) ?: 'banglaxpress.store';
        $order_ref = 'WC-' . $order->get_id() . '-' . substr(md5($order->get_order_key()), 0, 8);
        $payload = [
            'amount'           => (float) $order->get_total(),
            'currency'         => 'BDT',
            'merchantOrderRef' => $order_ref,
            'paymentMethod'    => $chosen,
            'originDomain'     => $site_host,
            'description'      => sprintf('WooCommerce Order #%s', $order->get_order_number()),
            'returnUrl'        => $this->get_return_url($order),
            'cancelUrl'        => $order->get_cancel_order_url_raw(),
            'customer'         => [
                'name'  => trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name()) ?: 'Customer',
                'email' => $order->get_billing_email() ?: 'customer@banglaxpress.store',
                'phone' => $order->get_billing_phone() ?: '',
            ],
        ];

        $response = wp_remote_post(BXPAY_WC_API_BASE . '/payments', [
            'timeout'   => 15,
            'sslverify' => true,
            'headers'   => [
                'Content-Type'    => 'application/json',
                'Authorization'   => 'Bearer ' . $api_key,
                'Idempotency-Key' => 'wc_order_' . $order->get_id() . '_' . $order->get_order_key(),
            ],
            'body' => wp_json_encode($payload),
        ]);

        if (is_wp_error($response)) {
            $this->log('Payment init network error: ' . $response->get_error_message(), 'error');
            wc_add_notice(__('Unable to connect to BanglaXpress PAY. Please try again.', 'banglaxpress-pay'), 'error');
            return ['result' => 'fail'];
        }

        $status_code = wp_remote_retrieve_response_code($response);
        $data = json_decode(wp_remote_retrieve_body($response), true);
        if ($status_code < 200 || $status_code >= 300 || empty($data['id'])) {
            $err_msg = $data['error']['message'] ?? __('Unable to initialize payment.', 'banglaxpress-pay');
            $this->log('Payment init error (' . $status_code . '): ' . $err_msg, 'error');
            wc_add_notice(esc_html($err_msg), 'error');
            return ['result' => 'fail'];
        }

        $order->update_meta_data('_bxpay_payment_id', sanitize_text_field($data['id']));
        $order->update_meta_data('_bxpay_order_ref', $order_ref);
        $order->update_meta_data('_bxpay_environment', $this->environment);
        $order->update_status('pending', __('Awaiting payment via BanglaXpress PAY hosted checkout.', 'banglaxpress-pay'));
        $order->save();

        $checkout_url = !empty($data['hostedCheckoutUrl'])
            ? esc_url_raw($data['hostedCheckoutUrl'])
            : BXPAY_WC_CHECKOUT_BASE . '/checkout/' . rawurlencode((string) ($data['checkoutSessionToken'] ?? ''));

        $this->log('Created payment ' . $data['id'] . ' for order #' . $order->get_id());

        return [
            'result'   => 'success',
            'redirect' => $checkout_url,
        ];
    }

    public function handle_webhook(): void
    {
        $raw_body = file_get_contents('php://input') ?: '';
        $sig_header = isset($_SERVER['HTTP_X_BANGLAXPRESS_SIGNATURE'])
            ? sanitize_text_field(wp_unslash($_SERVER['HTTP_X_BANGLAXPRESS_SIGNATURE']))
            : '';

        if (!$this->verify_signature($raw_body, $sig_header)) {
            $this->log('Rejected webhook due to invalid signature.', 'warning');
            status_header(401);
            wp_send_json(['error' => 'Invalid signature'], 401);
        }

        $payload = json_decode($raw_body, true);
        if (!is_array($payload) || empty($payload['type']) || empty($payload['data']['paymentId'])) {
            wp_send_json(['error' => 'Malformed webhook payload'], 400);
        }

        $event_id   = sanitize_text_field((string) ($payload['id'] ?? ''));
        $event_type = sanitize_text_field((string) $payload['type']);
        $payment_id = sanitize_text_field((string) $payload['data']['paymentId']);

        $orders = wc_get_orders([
            'limit'      => 1,
            'meta_key'   => '_bxpay_payment_id',
            'meta_value' => $payment_id,
        ]);

        if (empty($orders)) {
            wp_send_json(['received' => true, 'ignored' => 'order_not_found'], 200);
        }

        /** @var WC_Order $order */
        $order = $orders[0];

        // Duplicate webhook event protection
        $processed = $order->get_meta('_bxpay_processed_events', true);
        $processed = is_array($processed) ? $processed : [];
        if ($event_id !== '' && in_array($event_id, $processed, true)) {
            wp_send_json(['received' => true, 'duplicate' => true], 200);
        }

        // Cross-check authoritative payment state before marking paid
        if ($event_type === 'payment.succeeded') {
            $verified = $this->fetch_authoritative_status($payment_id);
            if ($verified && ($verified['status'] ?? '') === 'succeeded') {
                if (!$order->is_paid()) {
                    $trx = sanitize_text_field((string) ($verified['submittedTrxId'] ?? $payload['data']['trxId'] ?? $payment_id));
                    $order->payment_complete($trx);
                    $order->add_order_note(sprintf(__('BanglaXpress PAY verified payment succeeded (Payment ID: %s, TrxID: %s).', 'banglaxpress-pay'), $payment_id, $trx));
                }
            } else {
                $this->log('Webhook payment.succeeded refused because server status check was not succeeded for ' . $payment_id, 'warning');
                wp_send_json(['error' => 'Status verification mismatch'], 409);
            }
        } elseif ($event_type === 'payment.submitted' || $event_type === 'payment.under_review') {
            if (!$order->is_paid()) {
                $order->update_status('on-hold', sprintf(__('BanglaXpress PAY event %s received; awaiting verification.', 'banglaxpress-pay'), $event_type));
            }
        } elseif ($event_type === 'payment.failed') {
            if (!$order->is_paid()) {
                $order->update_status('failed', __('BanglaXpress PAY payment verification failed.', 'banglaxpress-pay'));
            }
        } elseif ($event_type === 'payment.cancelled' || $event_type === 'payment.expired') {
            if (!$order->is_paid()) {
                $order->update_status('cancelled', sprintf(__('BanglaXpress PAY event: %s.', 'banglaxpress-pay'), $event_type));
            }
        }

        if ($event_id !== '') {
            $processed[] = $event_id;
            $order->update_meta_data('_bxpay_processed_events', array_slice($processed, -25));
            $order->save();
        }

        $this->log('Processed webhook ' . $event_type . ' for payment ' . $payment_id);
        wp_send_json(['received' => true], 200);
    }

    public function render_thankyou_status(int $order_id): void
    {
        $order = wc_get_order($order_id);
        if (!$order) {
            return;
        }
        $payment_id = (string) $order->get_meta('_bxpay_payment_id');
        if ($payment_id && !$order->is_paid()) {
            $verified = $this->fetch_authoritative_status($payment_id);
            if ($verified && ($verified['status'] ?? '') === 'succeeded') {
                $trx = sanitize_text_field((string) ($verified['submittedTrxId'] ?? $payment_id));
                $order->payment_complete($trx);
                $order->add_order_note(sprintf(__('Confirmed verified via status check on thank-you page (TrxID: %s).', 'banglaxpress-pay'), $trx));
            }
        }
        echo '<p>' . esc_html__('Thank you. Order confirmation is updated automatically once your payment TrxID is verified.', 'banglaxpress-pay') . '</p>';
    }

    private function fetch_authoritative_status(string $payment_id): ?array
    {
        $api_key = $this->get_active_api_key();
        if (empty($api_key)) {
            return null;
        }
        $res = wp_remote_get(BXPAY_WC_API_BASE . '/payments/' . rawurlencode($payment_id) . '/status', [
            'timeout'   => 12,
            'sslverify' => true,
            'headers'   => [
                'Authorization' => 'Bearer ' . $api_key,
            ],
        ]);
        if (is_wp_error($res) || wp_remote_retrieve_response_code($res) !== 200) {
            return null;
        }
        $data = json_decode(wp_remote_retrieve_body($res), true);
        return is_array($data) ? $data : null;
    }

    private function verify_signature(string $raw_body, string $signature_header): bool
    {
        if (empty($this->webhook_secret) || empty($signature_header)) {
            return false;
        }
        $parts = [];
        foreach (explode(',', $signature_header) as $pair) {
            $kv = explode('=', trim($pair), 2);
            if (count($kv) === 2) {
                $parts[trim($kv[0])] = trim($kv[1]);
            }
        }
        if (empty($parts['t']) || empty($parts['v1']) || !ctype_digit((string) $parts['t'])) {
            return false;
        }
        $ts = (int) $parts['t'];
        if (abs(time() - $ts) > 300) {
            return false;
        }
        $expected = hash_hmac('sha256', $ts . '.' . $raw_body, $this->webhook_secret);
        return hash_equals($expected, $parts['v1']);
    }
}
