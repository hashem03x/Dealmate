<?php
/**
 * Plugin Name:       DealMate for WooCommerce
 * Description:       Lets customers buy your bundle offers together through DealMate. Each buyer gets their own WooCommerce order and shipment.
 * Version:           1.1.0
 * Requires at least: 6.4
 * Requires PHP:      8.1
 * Author:            DealMate
 * License:           GPL-2.0-or-later
 * Text Domain:       dealmate
 * Requires Plugins:  woocommerce
 * WC requires at least: 8.0
 * WC tested up to:   (verify on staging before release)
 */

defined( 'ABSPATH' ) || exit;

define( 'DEALMATE_VERSION', '1.1.0' );
define( 'DEALMATE_DIR', __DIR__ );

require_once DEALMATE_DIR . '/includes/class-dealmate-settings.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-signing.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-offers.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-rest.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-webhooks.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-admin.php';
require_once DEALMATE_DIR . '/includes/class-dealmate-badge.php';

add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
		}
	}
);

add_action(
	'plugins_loaded',
	function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			add_action(
				'admin_notices',
				function () {
					echo '<div class="notice notice-error"><p>' . esc_html__( 'DealMate for WooCommerce requires WooCommerce.', 'dealmate' ) . '</p></div>';
				}
			);
			return;
		}
		DealMate_Rest::init();
		DealMate_Webhooks::init();
		DealMate_Admin::init();
		DealMate_Offers::init();
		DealMate_Badge::init();
	}
);

register_deactivation_hook(
	__FILE__,
	function () {
		DealMate_Webhooks::send( 'plugin.disconnected', array() );
	}
);
