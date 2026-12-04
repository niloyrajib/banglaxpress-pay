<?php
/**
 * Plugin Name: BanglaXpress PAY – WooCommerce Payment Gateway
 * Plugin URI: https://docs.banglaxpress.store
 * Description: Non-custodial payment automation and verification gateway for WooCommerce supporting bKash, Nagad, Rocket, BanglaQR, and Bank Transfer via BanglaXpress PAY.
 * Version: 1.2.0
 * Author: BanglaXpress PAY
 * Author URI: https://banglaxpress.store
 * License: GPL-2.0-or-later
 * Text Domain: banglaxpress-pay
 * Requires at least: 6.0
 * Requires PHP: 8.1
 * WC requires at least: 7.0
 * WC tested up to: 9.4
 */

defined('ABSPATH') || exit;

define('BXPAY_WC_VERSION', '1.2.0');
define('BXPAY_WC_PLUGIN_FILE', __FILE__);
define('BXPAY_WC_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('BXPAY_WC_PLUGIN_URL', plugin_dir_url(__FILE__));
define('BXPAY_WC_API_BASE', 'https://api.banglaxpress.store/v1');
define('BXPAY_WC_CHECKOUT_BASE', 'https://checkout.banglaxpress.store');

add_action('before_woocommerce_init', static function () {
    if (class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('cart_checkout_blocks', __FILE__, true);
    }
});

add_action('plugins_loaded', static function () {
    if (!class_exists('WC_Payment_Gateway')) {
        return;
    }

    require_once BXPAY_WC_PLUGIN_DIR . 'includes/class-wc-gateway-banglaxpress.php';

    add_filter('woocommerce_payment_gateways', static function (array $gateways): array {
        $gateways[] = 'WC_Gateway_BanglaXpress';
        return $gateways;
    });
}, 11);

add_action('woocommerce_blocks_loaded', static function () {
    if (!class_exists(\Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType::class)) {
        return;
    }
    require_once BXPAY_WC_PLUGIN_DIR . 'includes/class-wc-gateway-banglaxpress-blocks.php';
    add_action(
        'woocommerce_blocks_payment_method_type_registration',
        static function (\Automattic\WooCommerce\Blocks\Payments\PaymentMethodRegistry $registry) {
            $registry->register(new WC_Gateway_BanglaXpress_Blocks());
        }
    );
});
