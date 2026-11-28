<?php
defined( 'ABSPATH' ) || exit;

/**
 * Signed REST API consumed by DealMate: /wp-json/dealmate/v1/*
 * Every route requires a valid DealMate signature; there is no public access.
 */
class DealMate_Rest {
	const NS = 'dealmate/v1';

	public static function init(): void {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function routes(): void {
		$auth = array( 'DealMate_Signing', 'verify' );
		$r    = function ( $path, $method, $cb ) use ( $auth ) {
			register_rest_route( self::NS, $path, array( 'methods' => $method, 'callback' => array( __CLASS__, $cb ), 'permission_callback' => $auth ) );
		};
		$r( '/status', 'GET', 'status' );
		$r( '/resolve', 'GET', 'resolve' );
		$r( '/products/(?P<id>\d+)', 'GET', 'product' );
		$r( '/products/(?P<id>\d+)/offers', 'GET', 'offers' );
		$r( '/inventory', 'POST', 'inventory' );
		$r( '/orders', 'POST', 'create_order' );
		$r( '/orders/(?P<id>\d+)', 'GET', 'order_status' );
		$r( '/orders/(?P<id>\d+)/shipments', 'GET', 'order_shipments' );
		$r( '/orders/(?P<id>\d+)/mark-paid', 'POST', 'mark_paid' );
		$r( '/orders/(?P<id>\d+)/cancel', 'POST', 'cancel_order' );
		$r( '/orders/(?P<id>\d+)/refund', 'POST', 'refund_order' );
	}

	private static function error( string $code, string $message, int $status ): WP_REST_Response {
		return new WP_REST_Response( array( 'code' => $code, 'message' => $message ), $status );
	}

	public static function status(): WP_REST_Response {
		$settings     = DealMate_Settings::get();
		$https        = 0 === strpos( home_url(), 'https://' );
		$manage_stock = 'yes' === get_option( 'woocommerce_manage_stock' );
		$cap          = function ( bool $ok, string $detail = '' ) {
			return array( 'supported' => $ok, 'detail' => $detail );
		};
		$logo_id = get_theme_mod( 'custom_logo' );
		return new WP_REST_Response(
			array(
				'connected'           => DealMate_Settings::is_connected(),
				'integration_id'      => (string) ( $settings['integration_id'] ?? '' ),
				'plugin_version'      => DEALMATE_VERSION,
				'woocommerce_version' => WC()->version,
				'store_name'          => get_bloginfo( 'name' ),
				'logo_url'            => $logo_id ? wp_get_attachment_image_url( $logo_id, 'thumbnail' ) : null,
				'currency'            => get_woocommerce_currency(),
				'domains'             => array( wp_parse_url( home_url(), PHP_URL_HOST ) ),
				'capabilities'        => array(
					'productRead'                => $cap( true ),
					'variantRead'                => $cap( true ),
					'inventoryRead'              => $cap( $manage_stock, $manage_stock ? '' : 'Enable stock management in WooCommerce settings' ),
					'bundlePricingValidation'    => $cap( true, 'DealMate offer definitions' ),
					'memberPriceAllocation'      => $cap( true, 'Per-item prices in DealMate offers' ),
					'inventoryReservation'       => $cap( $manage_stock, 'Stock reduced when each order is created' ),
					'multiCustomerOrderCreation' => $cap( true, 'One WooCommerce order per customer' ),
					'multiAddressFulfillment'    => $cap( true, 'Each order has its own shipping address' ),
					'shipmentTracking'           => $cap( true, class_exists( 'WC_Shipment_Tracking' ) ? 'WooCommerce Shipment Tracking' : 'DealMate tracking panel' ),
					'orderStatusWebhooks'        => $cap( $https && DealMate_Settings::is_connected(), $https ? '' : 'Site must use HTTPS' ),
					'cancellation'               => $cap( true ),
					'refunds'                    => $cap( function_exists( 'wc_create_refund' ) ),
				),
			)
		);
	}

	public static function resolve( WP_REST_Request $req ): WP_REST_Response {
		$path  = '/' . ltrim( (string) $req->get_param( 'path' ), '/' );
		$query = (string) $req->get_param( 'query' );
		parse_str( $query, $q );
		$id = 0;
		if ( ! empty( $q['p'] ) && ctype_digit( (string) $q['p'] ) ) {
			$id = (int) $q['p'];
		} elseif ( ! empty( $q['product'] ) ) {
			$post = get_page_by_path( sanitize_title( $q['product'] ), OBJECT, 'product' );
			$id   = $post ? $post->ID : 0;
		} else {
			$id = url_to_postid( home_url( $path ) );
		}
		$product = $id ? wc_get_product( $id ) : null;
		if ( $product && $product->is_type( 'variation' ) ) {
			$product = wc_get_product( $product->get_parent_id() );
		}
		if ( ! $product || 'publish' !== $product->get_status() ) {
			return self::error( 'NOT_FOUND', 'Product not found', 404 );
		}
		return new WP_REST_Response( array( 'product_id' => (string) $product->get_id() ) );
	}

	/**
	 * Variation attributes as human labels ("Color" => "Navy"), not slugs ("pa_color" => "navy").
	 * Returns null when a variation uses "Any …" for an attribute: the customer would have to pick a
	 * value DealMate can't send back as a distinct variation, so such variations are not offered.
	 */
	private static function variation_options( WC_Product $v ): ?array {
		$out    = array();
		$parent = wc_get_product( $v->get_parent_id() );
		foreach ( $v->get_variation_attributes( false ) as $attr => $value ) {
			if ( '' === (string) $value ) {
				return null;
			}
			$label = wc_attribute_label( $attr, $parent );
			$term  = taxonomy_exists( $attr ) ? get_term_by( 'slug', $value, $attr ) : false;
			$out[ $label ] = $term ? $term->name : (string) $value;
		}
		return $out;
	}

	private static function variant_view( WC_Product $p, string $title ): array {
		$image   = $p->get_image_id() ? wp_get_attachment_image_url( $p->get_image_id(), 'large' ) : null;
		$options = $p->is_type( 'variation' ) ? self::variation_options( $p ) : array();
		return array(
			'id'                 => (string) $p->get_id(),
			'title'              => $title,
			'options'            => $options ? $options : new stdClass(),
			'price'              => DealMate_Settings::decimal_string( $p->get_regular_price() ? $p->get_regular_price() : $p->get_price() ),
			'in_stock'           => null !== $options && $p->is_in_stock() && $p->is_purchasable(),
			'manage_stock'       => $p->managing_stock(),
			'stock_quantity'     => $p->get_stock_quantity(),
			'backorders_allowed' => $p->backorders_allowed(),
			'image'              => $image,
		);
	}

	public static function product( WP_REST_Request $req ): WP_REST_Response {
		$product = wc_get_product( (int) $req['id'] );
		if ( ! $product || $product->is_type( 'variation' ) ) {
			return self::error( 'NOT_FOUND', 'Product not found', 404 );
		}
		// Compatibility policy: only simple and variable products. Bundles, composites, grouped,
		// external, subscription and other plugin-defined types price items in ways DealMate can't
		// allocate per member, so they are refused rather than approximated.
		if ( ! in_array( $product->get_type(), array( 'simple', 'variable' ), true ) ) {
			return self::error( 'UNSUPPORTED_PRODUCT_TYPE', 'Product type ' . $product->get_type() . ' is not supported by DealMate', 422 );
		}
		$variants = array();
		if ( $product->is_type( 'variable' ) ) {
			foreach ( $product->get_children() as $child_id ) {
				$v = wc_get_product( $child_id );
				if ( $v ) {
					$variants[] = self::variant_view( $v, wc_get_formatted_variation( $v, true, false, false ) );
				}
			}
		} else {
			$variants[] = self::variant_view( $product, $product->get_name() );
		}
		$images = array_filter( array_map( fn( $id ) => wp_get_attachment_image_url( $id, 'large' ), array_merge( array( $product->get_image_id() ), $product->get_gallery_image_ids() ) ) );
		$terms  = get_the_terms( $product->get_id(), 'product_cat' );
		return new WP_REST_Response(
			array(
				'id'          => (string) $product->get_id(),
				'title'       => $product->get_name(),
				'description' => wp_strip_all_tags( $product->get_short_description() ? $product->get_short_description() : $product->get_description() ),
				'category'    => is_array( $terms ) && $terms ? $terms[0]->name : null,
				'images'      => array_values( $images ),
				'url'         => get_permalink( $product->get_id() ),
				'currency'    => get_woocommerce_currency(),
				'status'      => $product->get_status(),
				'variants'    => $variants,
			)
		);
	}

	public static function offers( WP_REST_Request $req ): WP_REST_Response {
		return new WP_REST_Response( array( 'offers' => DealMate_Offers::for_product( (int) $req['id'] ) ) );
	}

	public static function inventory( WP_REST_Request $req ): WP_REST_Response {
		$out = array();
		foreach ( (array) $req->get_param( 'variant_ids' ) as $id ) {
			$p                    = wc_get_product( (int) $id );
			$out[ (string) $id ] = ( $p && $p->managing_stock() && ! $p->backorders_allowed() ) ? (int) $p->get_stock_quantity() : null;
		}
		return new WP_REST_Response( array( 'inventory' => $out ) );
	}

	private static function find_by_reference( string $reference ): ?WC_Order {
		$orders = wc_get_orders( array( 'limit' => 1, 'meta_key' => '_dealmate_reference', 'meta_value' => $reference ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
		return $orders ? $orders[0] : null;
	}

	private static function decision( WC_Order $order ): string {
		$review = $order->get_meta( '_dealmate_review' );
		if ( 'rejected' === $review || $order->has_status( array( 'cancelled', 'failed' ) ) ) {
			return 'REJECTED';
		}
		return 'pending' === $review ? 'PENDING_REVIEW' : 'ACCEPTED';
	}

	/** Creates one customer's order. Idempotent on the DealMate reference. */
	public static function create_order( WP_REST_Request $req ): WP_REST_Response {
		$reference = sanitize_text_field( (string) $req->get_param( 'reference' ) );
		if ( '' === $reference || $reference !== (string) $req->get_header( 'idempotency-key' ) ) {
			return self::error( 'INVALID_REFERENCE', 'Missing or mismatched idempotency key', 422 );
		}
		$existing = self::find_by_reference( $reference );
		if ( $existing ) {
			return new WP_REST_Response( array( 'order_id' => (string) $existing->get_id(), 'order_number' => $existing->get_order_number(), 'merchant_decision' => self::decision( $existing ) ) );
		}
		if ( get_woocommerce_currency() !== $req->get_param( 'currency' ) ) {
			return self::error( 'CURRENCY_MISMATCH', 'Currency does not match the store', 422 );
		}

		$lines = (array) $req->get_param( 'lines' );
		foreach ( $lines as $line ) {
			$p = wc_get_product( (int) ( $line['variant_id'] ?? 0 ) );
			if ( ! $p || ! $p->is_purchasable() || ! $p->has_enough_stock( (int) $line['quantity'] ) ) {
				return self::error( 'OUT_OF_STOCK', 'A product in this order is unavailable', 409 );
			}
		}

		$order = wc_create_order( array( 'status' => 'pending', 'created_via' => 'dealmate' ) );
		foreach ( $lines as $line ) {
			$p     = wc_get_product( (int) $line['variant_id'] );
			$qty   = (int) $line['quantity'];
			$total = DealMate_Settings::minor_to_decimal( (int) $line['unit_amount_minor'] * $qty );
			$order->add_product( $p, $qty, array( 'subtotal' => $total, 'total' => $total ) );
		}
		foreach ( (array) $req->get_param( 'fees' ) as $fee ) {
			if ( 'SHIPPING' === ( $fee['code'] ?? '' ) ) {
				$item = new WC_Order_Item_Shipping();
				$item->set_method_title( sanitize_text_field( $fee['label'] ?? 'Shipping' ) );
				$item->set_total( DealMate_Settings::minor_to_decimal( (int) $fee['amount_minor'] ) );
			} else {
				$item = new WC_Order_Item_Fee();
				$item->set_name( sanitize_text_field( $fee['label'] ?? 'Fee' ) );
				$item->set_total( DealMate_Settings::minor_to_decimal( (int) $fee['amount_minor'] ) );
			}
			$order->add_item( $item );
		}

		$a        = (array) $req->get_param( 'shipping_address' );
		$customer = (array) $req->get_param( 'customer' );
		$name     = explode( ' ', trim( (string) ( $a['recipientName'] ?? $customer['name'] ?? '' ) ), 2 );
		$address  = array(
			'first_name' => sanitize_text_field( $name[0] ?? '' ),
			'last_name'  => sanitize_text_field( $name[1] ?? '' ),
			'address_1'  => sanitize_text_field( $a['line1'] ?? '' ),
			'address_2'  => sanitize_text_field( $a['line2'] ?? '' ),
			'city'       => sanitize_text_field( $a['city'] ?? '' ),
			'state'      => self::state_code( (string) ( $a['countryCode'] ?? '' ), (string) ( $a['regionCode'] ?? '' ), (string) ( $a['region'] ?? '' ) ),
			'postcode'   => sanitize_text_field( $a['postalCode'] ?? '' ),
			'country'    => sanitize_text_field( $a['countryCode'] ?? '' ),
			'phone'      => sanitize_text_field( $a['phone'] ?? $customer['phone'] ?? '' ),
		);
		$order->set_address( $address, 'shipping' );
		$order->set_address( array_merge( $address, array( 'email' => sanitize_email( $customer['email'] ?? '' ) ) ), 'billing' );
		// Landmark and delivery instructions (Egyptian addresses often rely on them).
		if ( ! empty( $a['deliveryNote'] ) ) {
			$order->set_customer_note( sanitize_textarea_field( (string) $a['deliveryNote'] ) );
		}
		$order->update_meta_data( '_dealmate_reference', $reference );
		$order->update_meta_data( '_dealmate_group', sanitize_text_field( (string) $req->get_param( 'group_reference' ) ) );
		if ( DealMate_Settings::require_review() ) {
			$order->update_meta_data( '_dealmate_review', 'pending' );
		}
		// Totals are DealMate's authoritative allocation; taxes are included in the offer prices.
		$order->calculate_totals( false );
		$order->add_order_note( __( 'Created by DealMate as part of a group purchase. Ship to this customer only.', 'dealmate' ) );
		$order->save();
		wc_reduce_stock_levels( $order->get_id() ); // reserves stock; WooCommerce restores it on cancellation

		return new WP_REST_Response( array( 'order_id' => (string) $order->get_id(), 'order_number' => $order->get_order_number(), 'merchant_decision' => self::decision( $order ) ), 201 );
	}

	/**
	 * DealMate sends ISO 3166-2 subdivision codes (Egypt: "C", "GZ", "ALX", …). WooCommerce keys Egyptian
	 * states as "EG" + code (EGC, EGGZ, EGALX). Unknown codes fall back to the region name.
	 */
	public static function state_code( string $country, string $code, string $name ): string {
		$code = strtoupper( sanitize_text_field( $code ) );
		if ( '' !== $code && function_exists( 'WC' ) ) {
			$states    = WC()->countries->get_states( $country );
			$candidate = 'EG' === $country ? 'EG' . $code : $code;
			if ( is_array( $states ) && isset( $states[ $candidate ] ) ) {
				return $candidate;
			}
		}
		return sanitize_text_field( $name );
	}

	private static function dealmate_order( int $id ): ?WC_Order {
		$order = wc_get_order( $id );
		return ( $order && $order->get_meta( '_dealmate_reference' ) ) ? $order : null;
	}

	public static function shipments_for( WC_Order $order ): array {
		$list = (array) $order->get_meta( '_dealmate_shipments' );
		foreach ( (array) $order->get_meta( '_wc_shipment_tracking_items' ) as $t ) {
			if ( empty( $t['tracking_id'] ) ) {
				continue;
			}
			$list[] = array(
				'id'              => 'wst-' . $t['tracking_id'],
				'carrier'         => $t['tracking_provider'] ? $t['tracking_provider'] : ( $t['custom_tracking_provider'] ?? null ),
				'tracking_number' => $t['tracking_number'] ?? null,
				'tracking_url'    => $t['custom_tracking_link'] ?? null,
				'status'          => 'IN_TRANSIT',
			);
		}
		return array_values( array_filter( $list, 'is_array' ) );
	}

	public static function order_status( WP_REST_Request $req ): WP_REST_Response {
		$order = self::dealmate_order( (int) $req['id'] );
		if ( ! $order ) {
			return self::error( 'NOT_FOUND', 'Order not found', 404 );
		}
		$shipments = self::shipments_for( $order );
		$fulfilled = $order->has_status( 'completed' ) || ( $shipments && 'yes' === $order->get_meta( '_dealmate_fully_shipped' ) );
		return new WP_REST_Response(
			array(
				'status'             => $order->get_status(),
				'cancelled'          => $order->has_status( array( 'cancelled', 'failed' ) ),
				'refunded'           => $order->has_status( 'refunded' ),
				'merchant_decision'  => self::decision( $order ),
				'reason'             => (string) $order->get_meta( '_dealmate_review_reason' ),
				'fulfillment_status' => $fulfilled ? 'FULFILLED' : ( $shipments ? 'PARTIAL' : 'UNFULFILLED' ),
			)
		);
	}

	public static function order_shipments( WP_REST_Request $req ): WP_REST_Response {
		$order = self::dealmate_order( (int) $req['id'] );
		return $order ? new WP_REST_Response( array( 'shipments' => self::shipments_for( $order ) ) ) : self::error( 'NOT_FOUND', 'Order not found', 404 );
	}

	public static function mark_paid( WP_REST_Request $req ): WP_REST_Response {
		$order = self::dealmate_order( (int) $req['id'] );
		if ( ! $order ) {
			return self::error( 'NOT_FOUND', 'Order not found', 404 );
		}
		if ( ! $order->is_paid() ) {
			$order->payment_complete( sanitize_text_field( (string) $req->get_param( 'payment_reference' ) ) );
		}
		return new WP_REST_Response( array( 'ok' => true ) );
	}

	public static function cancel_order( WP_REST_Request $req ): WP_REST_Response {
		$order = self::dealmate_order( (int) $req['id'] );
		if ( ! $order ) {
			return self::error( 'NOT_FOUND', 'Order not found', 404 );
		}
		if ( ! $order->has_status( 'cancelled' ) ) {
			$order->update_status( 'cancelled', sanitize_text_field( 'DealMate: ' . (string) $req->get_param( 'reason' ) ) );
		}
		return new WP_REST_Response( array( 'ok' => true ) );
	}

	public static function refund_order( WP_REST_Request $req ): WP_REST_Response {
		$order = self::dealmate_order( (int) $req['id'] );
		if ( ! $order ) {
			return self::error( 'NOT_FOUND', 'Order not found', 404 );
		}
		$refund = wc_create_refund(
			array(
				'order_id'       => $order->get_id(),
				'amount'         => DealMate_Settings::minor_to_decimal( (int) $req->get_param( 'amount_minor' ) ),
				'reason'         => sanitize_text_field( (string) $req->get_param( 'reason' ) ),
				'refund_payment' => false,
				'restock_items'  => true,
			)
		);
		return is_wp_error( $refund ) ? self::error( 'REFUND_FAILED', $refund->get_error_message(), 422 ) : new WP_REST_Response( array( 'ok' => true ) );
	}
}
