<?php
defined( 'ABSPATH' ) || exit;

/**
 * Request signing shared with DealMate (see backend/src/modules/integrations/woocommerce/signing.js).
 *
 *   string-to-sign = METHOD \n PATH_WITH_QUERY \n TIMESTAMP \n NONCE \n hex(sha256(body))
 *   signature      = hex(HMAC-SHA256(secret, string-to-sign))
 */
class DealMate_Signing {
	const MAX_SKEW = 300;

	public static function string_to_sign( string $method, string $path, string $timestamp, string $nonce, string $body ): string {
		return implode( "\n", array( strtoupper( $method ), $path, $timestamp, $nonce, hash( 'sha256', $body ) ) );
	}

	public static function sign( string $secret, string $method, string $path, string $body ): array {
		$timestamp = (string) time();
		$nonce     = rtrim( strtr( base64_encode( random_bytes( 16 ) ), '+/', '-_' ), '=' );
		return array(
			'X-DealMate-Timestamp' => $timestamp,
			'X-DealMate-Nonce'     => $nonce,
			'X-DealMate-Signature' => hash_hmac( 'sha256', self::string_to_sign( $method, $path, $timestamp, $nonce, $body ), $secret ),
		);
	}

	/** Verifies an inbound DealMate request, including timestamp window and nonce replay protection. */
	public static function verify( WP_REST_Request $request ): bool {
		$settings = DealMate_Settings::get();
		if ( empty( $settings['api_secret'] ) ) {
			return false;
		}
		$timestamp = (string) $request->get_header( 'x-dealmate-timestamp' );
		$nonce     = (string) $request->get_header( 'x-dealmate-nonce' );
		$signature = (string) $request->get_header( 'x-dealmate-signature' );
		$integration = (string) $request->get_header( 'x-dealmate-integration' );

		if ( ! ctype_digit( $timestamp ) || abs( time() - (int) $timestamp ) > self::MAX_SKEW ) {
			return false;
		}
		if ( ! preg_match( '/^[A-Za-z0-9_-]{16,64}$/', $nonce ) || ! hash_equals( (string) $settings['integration_id'], $integration ) ) {
			return false;
		}
		// The exact path + query DealMate signed (as received, before WordPress rewrites).
		$path     = isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		$expected = hash_hmac( 'sha256', self::string_to_sign( $request->get_method(), $path, $timestamp, $nonce, (string) $request->get_body() ), $settings['api_secret'] );
		if ( ! hash_equals( $expected, $signature ) ) {
			return false;
		}
		$key = 'dealmate_nonce_' . md5( $nonce );
		if ( get_transient( $key ) ) {
			return false; // replay
		}
		set_transient( $key, 1, 2 * self::MAX_SKEW );
		return true;
	}
}
