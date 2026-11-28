<?php
defined( 'ABSPATH' ) || exit;

/**
 * Stores the connection with DealMate. Secrets live in a non-autoloaded option and are never
 * printed back in the admin UI.
 */
class DealMate_Settings {
	const OPTION = 'dealmate_connection';

	public static function get(): array {
		$value = get_option( self::OPTION, array() );
		return is_array( $value ) ? $value : array();
	}

	public static function save( array $value ): void {
		update_option( self::OPTION, $value, false );
	}

	public static function clear(): void {
		delete_option( self::OPTION );
	}

	public static function is_connected(): bool {
		$s = self::get();
		return ! empty( $s['integration_id'] ) && ! empty( $s['api_secret'] ) && ! empty( $s['webhook_secret'] );
	}

	public static function require_review(): bool {
		return 'yes' === get_option( 'dealmate_require_review', 'no' );
	}

	/** DealMate sends integer minor units; WooCommerce stores decimals. */
	public static function minor_to_decimal( int $minor ): string {
		$decimals = wc_get_price_decimals();
		return number_format( $minor / ( 10 ** $decimals ), $decimals, '.', '' );
	}

	public static function decimal_string( $amount ): string {
		return wc_format_decimal( $amount, wc_get_price_decimals() );
	}
}
