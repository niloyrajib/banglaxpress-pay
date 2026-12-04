<?php

defined('ABSPATH') || exit;

use Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType;

final class WC_Gateway_BanglaXpress_Blocks extends AbstractPaymentMethodType
{
    protected $name = 'banglaxpress_pay';

    public function initialize(): void
    {
        $this->settings = get_option('woocommerce_banglaxpress_pay_settings', []);
    }

    public function is_active(): bool
    {
        return ($this->settings['enabled'] ?? 'no') === 'yes';
    }

    public function get_payment_method_script_handles(): array
    {
        wp_register_script(
            'bxpay-wc-blocks',
            BXPAY_WC_PLUGIN_URL . 'assets/js/blocks.js',
            ['wc-blocks-registry', 'wc-settings', 'wp-element', 'wp-html-entities', 'wp-i18n'],
            BXPAY_WC_VERSION,
            true
        );
        return ['bxpay-wc-blocks'];
    }

    public function get_payment_method_data(): array
    {
        // Only public storefront display fields — never pass API keys or webhook secrets
        return [
            'title'          => $this->settings['title'] ?? 'BanglaXpress PAY',
            'description'    => $this->settings['description'] ?? 'Pay safely via bKash, Nagad, Rocket, BanglaQR, or Bank Transfer.',
            'defaultChannel' => $this->settings['default_method'] ?? 'bkash',
        ];
    }
}
