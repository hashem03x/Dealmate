<?php
defined( 'ABSPATH' ) || exit;

/**
 * Merchant-facing pieces inside WordPress admin: connect to DealMate, review DealMate orders, and
 * add tracking for each customer's shipment. There is no separate merchant dashboard.
 */
class DealMate_Admin {
	public static function init(): void {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_post_dealmate_connect', array( __CLASS__, 'connect' ) );
		add_action( 'admin_post_dealmate_disconnect', array( __CLASS__, 'disconnect' ) );
		add_action( 'admin_post_dealmate_review_setting', array( __CLASS__, 'save_review_setting' ) );
		add_action( 'add_meta_boxes', array( __CLASS__, 'order_box' ) );
		add_action( 'woocommerce_process_shop_order_meta', array( __CLASS__, 'save_order_box' ) );
	}

	public static function menu(): void {
		add_submenu_page( 'woocommerce', 'DealMate', 'DealMate', 'manage_woocommerce', 'dealmate', array( __CLASS__, 'page' ) );
	}

	public static function page(): void {
		$s = DealMate_Settings::get();
		echo '<div class="wrap"><h1>DealMate</h1>';
		if ( isset( $_GET['dealmate_error'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			echo '<div class="notice notice-error"><p>' . esc_html( sanitize_text_field( wp_unslash( $_GET['dealmate_error'] ) ) ) . '</p></div>'; // phpcs:ignore WordPress.Security.NonceVerification
		}
		if ( DealMate_Settings::is_connected() ) {
			echo '<p>' . esc_html__( 'Connected to DealMate. Customers can create group purchases for your DealMate offers once DealMate has reviewed your store.', 'dealmate' ) . '</p>';
			echo '<p><strong>' . esc_html__( 'Integration ID:', 'dealmate' ) . '</strong> ' . esc_html( $s['integration_id'] ) . '</p>';
			echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
			wp_nonce_field( 'dealmate_disconnect' );
			echo '<input type="hidden" name="action" value="dealmate_disconnect" />';
			submit_button( __( 'Disconnect', 'dealmate' ), 'secondary' );
			echo '</form>';
		} else {
			echo '<p>' . esc_html__( 'Enter the DealMate API URL and the connection code from your DealMate merchant dashboard (Integration page). The code can be used once and expires after 24 hours.', 'dealmate' ) . '</p>';
			echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
			wp_nonce_field( 'dealmate_connect' );
			echo '<input type="hidden" name="action" value="dealmate_connect" />';
			echo '<table class="form-table"><tr><th><label for="dm_api">' . esc_html__( 'DealMate API URL', 'dealmate' ) . '</label></th><td><input id="dm_api" name="api_url" type="url" class="regular-text" required placeholder="https://api.dealmate.app" /></td></tr>';
			echo '<tr><th><label for="dm_code">' . esc_html__( 'Connection code', 'dealmate' ) . '</label></th><td><input id="dm_code" name="code" type="text" class="regular-text" required autocomplete="off" /></td></tr></table>';
			submit_button( __( 'Connect to DealMate', 'dealmate' ) );
			echo '</form>';
		}
		echo '<hr /><h2>' . esc_html__( 'Store badge', 'dealmate' ) . '</h2>';
		echo '<p>' . esc_html__( 'Show “Available on DealMate” on your site with the “DealMate store badge” block, or the shortcode [dealmate_store_badge] (options: style="light|dark|brand", show_text="no"). It only appears while your store is active on DealMate.', 'dealmate' ) . '</p>';
		echo '<hr /><h2>' . esc_html__( 'Order review', 'dealmate' ) . '</h2>';
		echo '<form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '">';
		wp_nonce_field( 'dealmate_review_setting' );
		echo '<input type="hidden" name="action" value="dealmate_review_setting" />';
		echo '<label><input type="checkbox" name="require_review" value="yes" ' . checked( true, DealMate_Settings::require_review(), false ) . ' /> ';
		echo esc_html__( 'Review each DealMate order before accepting it', 'dealmate' ) . '</label>';
		submit_button( __( 'Save', 'dealmate' ), 'secondary' );
		echo '</form></div>';
	}

	public static function save_review_setting(): void {
		if ( ! current_user_can( 'manage_woocommerce' ) || ! check_admin_referer( 'dealmate_review_setting' ) ) {
			wp_die( esc_html__( 'Not allowed.', 'dealmate' ) );
		}
		update_option( 'dealmate_require_review', isset( $_POST['require_review'] ) ? 'yes' : 'no', false );
		wp_safe_redirect( admin_url( 'admin.php?page=dealmate' ) );
		exit;
	}

	public static function connect(): void {
		if ( ! current_user_can( 'manage_woocommerce' ) || ! check_admin_referer( 'dealmate_connect' ) ) {
			wp_die( esc_html__( 'Not allowed.', 'dealmate' ) );
		}
		$api  = esc_url_raw( wp_unslash( $_POST['api_url'] ?? '' ) );
		$code = sanitize_text_field( wp_unslash( $_POST['code'] ?? '' ) );
		$back = admin_url( 'admin.php?page=dealmate' );
		if ( 0 !== strpos( $api, 'https://' ) ) {
			wp_safe_redirect( add_query_arg( 'dealmate_error', rawurlencode( 'The DealMate API URL must start with https://' ), $back ) );
			exit;
		}
		$res = wp_remote_post(
			rtrim( $api, '/' ) . '/api/integrations/woocommerce/connect',
			array(
				'headers'     => array( 'Content-Type' => 'application/json' ),
				'body'        => wp_json_encode( array( 'code' => $code, 'site_url' => home_url(), 'plugin_version' => DEALMATE_VERSION, 'woocommerce_version' => WC()->version ) ),
				'timeout'     => 15,
				'redirection' => 0,
			)
		);
		$body = is_wp_error( $res ) ? null : json_decode( wp_remote_retrieve_body( $res ), true );
		if ( ! is_array( $body ) || empty( $body['integration_id'] ) ) {
			$msg = is_array( $body ) && isset( $body['error']['message'] ) ? $body['error']['message'] : 'Could not connect to DealMate.';
			wp_safe_redirect( add_query_arg( 'dealmate_error', rawurlencode( $msg ), $back ) );
			exit;
		}
		DealMate_Settings::save(
			array(
				'api_url'        => $api,
				'integration_id' => sanitize_text_field( $body['integration_id'] ),
				'api_secret'     => sanitize_text_field( $body['api_secret'] ),
				'webhook_secret' => sanitize_text_field( $body['webhook_secret'] ),
				'webhook_url'    => esc_url_raw( $body['webhook_url'] ),
			)
		);
		DealMate_Badge::flush();
		wp_safe_redirect( $back );
		exit;
	}

	public static function disconnect(): void {
		if ( ! current_user_can( 'manage_woocommerce' ) || ! check_admin_referer( 'dealmate_disconnect' ) ) {
			wp_die( esc_html__( 'Not allowed.', 'dealmate' ) );
		}
		DealMate_Webhooks::send( 'plugin.disconnected', array() );
		DealMate_Settings::clear();
		DealMate_Badge::flush();
		wp_safe_redirect( admin_url( 'admin.php?page=dealmate' ) );
		exit;
	}

	public static function order_box(): void {
		$screen = function_exists( 'wc_get_page_screen_id' ) ? wc_get_page_screen_id( 'shop-order' ) : 'shop_order';
		add_meta_box( 'dealmate-order', 'DealMate', array( __CLASS__, 'render_order_box' ), $screen, 'side', 'high' );
	}

	public static function render_order_box( $post_or_order ): void {
		$order = $post_or_order instanceof WC_Order ? $post_or_order : wc_get_order( $post_or_order->ID );
		if ( ! $order || ! $order->get_meta( '_dealmate_reference' ) ) {
			echo '<p>' . esc_html__( 'Not a DealMate order.', 'dealmate' ) . '</p>';
			return;
		}
		wp_nonce_field( 'dealmate_order_box', 'dealmate_order_nonce' );
		echo '<p>' . esc_html__( 'Part of DealMate group', 'dealmate' ) . ' <code>' . esc_html( $order->get_meta( '_dealmate_group' ) ) . '</code></p>';
		if ( 'pending' === $order->get_meta( '_dealmate_review' ) ) {
			echo '<p><label><input type="radio" name="dealmate_review" value="accepted" /> ' . esc_html__( 'Accept order', 'dealmate' ) . '</label><br />';
			echo '<label><input type="radio" name="dealmate_review" value="rejected" /> ' . esc_html__( 'Reject order', 'dealmate' ) . '</label></p>';
		}
		echo '<p><strong>' . esc_html__( 'Add shipment', 'dealmate' ) . '</strong></p>';
		echo '<p><input type="text" name="dealmate_carrier" placeholder="' . esc_attr__( 'Carrier', 'dealmate' ) . '" style="width:100%" /></p>';
		echo '<p><input type="text" name="dealmate_tracking" placeholder="' . esc_attr__( 'Tracking number', 'dealmate' ) . '" style="width:100%" /></p>';
		echo '<p><input type="url" name="dealmate_tracking_url" placeholder="https://" style="width:100%" /></p>';
		echo '<p><select name="dealmate_ship_status" style="width:100%"><option value="IN_TRANSIT">In transit</option><option value="OUT_FOR_DELIVERY">Out for delivery</option><option value="DELIVERED">Delivered</option></select></p>';
		echo '<p><label><input type="checkbox" name="dealmate_fully_shipped" value="yes" ' . checked( 'yes', $order->get_meta( '_dealmate_fully_shipped' ), false ) . ' /> ' . esc_html__( 'All items have shipped', 'dealmate' ) . '</label></p>';
		foreach ( DealMate_Rest::shipments_for( $order ) as $s ) {
			echo '<p>' . esc_html( trim( ( $s['carrier'] ?? '' ) . ' ' . ( $s['tracking_number'] ?? '' ) . ' — ' . ( $s['status'] ?? '' ) ) ) . '</p>';
		}
	}

	public static function save_order_box( $order_id ): void {
		if ( ! isset( $_POST['dealmate_order_nonce'] ) || ! wp_verify_nonce( sanitize_text_field( wp_unslash( $_POST['dealmate_order_nonce'] ) ), 'dealmate_order_box' ) || ! current_user_can( 'edit_shop_orders' ) ) {
			return;
		}
		$order = wc_get_order( $order_id );
		if ( ! $order || ! $order->get_meta( '_dealmate_reference' ) ) {
			return;
		}
		$changed = false;
		$review  = sanitize_text_field( wp_unslash( $_POST['dealmate_review'] ?? '' ) );
		if ( in_array( $review, array( 'accepted', 'rejected' ), true ) && 'pending' === $order->get_meta( '_dealmate_review' ) ) {
			$order->update_meta_data( '_dealmate_review', $review );
			$changed = true;
		}
		$tracking = sanitize_text_field( wp_unslash( $_POST['dealmate_tracking'] ?? '' ) );
		if ( '' !== $tracking ) {
			$list   = (array) $order->get_meta( '_dealmate_shipments' );
			$status = sanitize_text_field( wp_unslash( $_POST['dealmate_ship_status'] ?? 'IN_TRANSIT' ) );
			$found  = false;
			foreach ( $list as &$s ) {
				if ( ( $s['tracking_number'] ?? '' ) === $tracking ) {
					$s['status'] = $status;
					$found       = true;
				}
			}
			unset( $s );
			if ( ! $found ) {
				$list[] = array(
					'id'              => wp_generate_uuid4(),
					'carrier'         => sanitize_text_field( wp_unslash( $_POST['dealmate_carrier'] ?? '' ) ),
					'tracking_number' => $tracking,
					'tracking_url'    => esc_url_raw( wp_unslash( $_POST['dealmate_tracking_url'] ?? '' ) ),
					'status'          => $status,
				);
			}
			$order->update_meta_data( '_dealmate_shipments', $list );
			$changed = true;
		}
		$fully = isset( $_POST['dealmate_fully_shipped'] ) ? 'yes' : 'no';
		if ( $order->get_meta( '_dealmate_fully_shipped' ) !== $fully ) {
			$order->update_meta_data( '_dealmate_fully_shipped', $fully );
			$changed = true;
		}
		if ( $changed ) {
			$order->save();
			DealMate_Webhooks::send( '' !== $tracking ? 'order.shipment_updated' : 'order.updated', array( 'order_id' => (string) $order_id ) );
		}
	}
}
