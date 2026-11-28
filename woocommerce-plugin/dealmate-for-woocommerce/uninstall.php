<?php
/**
 * Removes DealMate's stored connection (including its secrets) and settings when the plugin is deleted.
 * Order metadata on existing WooCommerce orders is kept: those orders remain the merchant's records.
 */
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'dealmate_connection' );
delete_option( 'dealmate_require_review' );
wp_clear_scheduled_hook( 'dealmate_retry_webhook' );
