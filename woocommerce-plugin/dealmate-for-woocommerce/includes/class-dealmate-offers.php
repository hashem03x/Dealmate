<?php
defined( 'ABSPATH' ) || exit;

/**
 * Merchant-defined group offers, stored per product in the `_dealmate_offers` meta as JSON.
 *
 * Offer shape:
 * {
 *   "id": "tee-3-for-1500",            stable id (never reuse for a different deal)
 *   "title": "Any 3 tees for 1,500",
 *   "description": "",
 *   "bundle_price": "1500.00",
 *   "components": [ { "key": "tee", "title": "Tee", "quantity": 3, "unit_price": "500.00", "variant_ids": [ 101, 102 ] } ],
 *   "max_units_per_member": 2,
 *   "taxes_included": true,
 *   "member_fees": [ { "code": "SHIPPING", "label": "Shipping", "amount": "40.00" } ],
 *   "conditions": [ "Prices include VAT" ],
 *   "starts_at": null, "ends_at": "2026-12-31T23:59:59Z",
 *   "active": true
 * }
 *
 * Third-party bundle plugins are not read: their APIs differ. DealMate validates that the component
 * prices add up exactly to the bundle price before customers can use an offer.
 */
class DealMate_Offers {
	const META = '_dealmate_offers';

	public static function init(): void {
		add_action( 'woocommerce_product_options_general_product_data', array( __CLASS__, 'render_field' ) );
		add_action( 'woocommerce_admin_process_product_object', array( __CLASS__, 'save_field' ) );
	}

	public static function for_product( int $product_id ): array {
		$raw    = get_post_meta( $product_id, self::META, true );
		$offers = is_string( $raw ) && '' !== $raw ? json_decode( $raw, true ) : array();
		if ( ! is_array( $offers ) ) {
			return array();
		}
		$currency = get_woocommerce_currency();
		$out      = array();
		foreach ( $offers as $o ) {
			if ( ! is_array( $o ) || empty( $o['id'] ) ) {
				continue;
			}
			$out[] = array(
				'id'                   => (string) $o['id'],
				'title'                => (string) ( $o['title'] ?? '' ),
				'description'          => (string) ( $o['description'] ?? '' ),
				'currency'             => $currency,
				'bundle_price'         => DealMate_Settings::decimal_string( $o['bundle_price'] ?? '' ),
				'components'           => array_map(
					function ( $c ) {
						return array(
							'key'         => (string) ( $c['key'] ?? '' ),
							'title'       => (string) ( $c['title'] ?? '' ),
							'quantity'    => (int) ( $c['quantity'] ?? 0 ),
							'unit_price'  => DealMate_Settings::decimal_string( $c['unit_price'] ?? '' ),
							'variant_ids' => array_map( 'strval', (array) ( $c['variant_ids'] ?? array() ) ),
						);
					},
					(array) ( $o['components'] ?? array() )
				),
				'max_units_per_member' => isset( $o['max_units_per_member'] ) ? (int) $o['max_units_per_member'] : null,
				'taxes_included'       => true === ( $o['taxes_included'] ?? false ),
				'member_fees'          => array_map(
					function ( $f ) {
						return array(
							'code'   => (string) ( $f['code'] ?? '' ),
							'label'  => (string) ( $f['label'] ?? '' ),
							'amount' => DealMate_Settings::decimal_string( $f['amount'] ?? '' ),
						);
					},
					(array) ( $o['member_fees'] ?? array() )
				),
				'conditions'           => array_map( 'strval', (array) ( $o['conditions'] ?? array() ) ),
				'starts_at'            => $o['starts_at'] ?? null,
				'ends_at'              => $o['ends_at'] ?? null,
				'active'               => true === ( $o['active'] ?? false ),
			);
		}
		return $out;
	}

	public static function render_field(): void {
		global $post;
		echo '<div class="options_group">';
		woocommerce_wp_textarea_input(
			array(
				'id'          => self::META,
				'label'       => __( 'DealMate group offers (JSON)', 'dealmate' ),
				'description' => __( 'Bundle offers customers can buy together on DealMate. Item prices must add up exactly to the bundle price.', 'dealmate' ),
				'desc_tip'    => true,
				'value'       => (string) get_post_meta( $post->ID, self::META, true ),
				'style'       => 'font-family: monospace; min-height: 8em;',
			)
		);
		echo '</div>';
	}

	public static function save_field( WC_Product $product ): void {
		if ( ! isset( $_POST[ self::META ] ) || ! current_user_can( 'edit_product', $product->get_id() ) ) { // phpcs:ignore WordPress.Security.NonceVerification -- WooCommerce verifies the product form nonce.
			return;
		}
		$raw = trim( wp_unslash( $_POST[ self::META ] ) ); // phpcs:ignore WordPress.Security.NonceVerification, WordPress.Security.ValidatedSanitizedInput
		if ( '' === $raw ) {
			$product->delete_meta_data( self::META );
			return;
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			WC_Admin_Meta_Boxes::add_error( __( 'DealMate offers were not saved: the JSON is invalid.', 'dealmate' ) );
			return;
		}
		$product->update_meta_data( self::META, wp_json_encode( $decoded ) );
	}
}
