<?php
defined( 'ABSPATH' ) || exit;

/**
 * Signed outbound events to DealMate. DealMate treats them as triggers and re-reads the order through
 * the signed REST API, so payloads carry identifiers only (no customer data).
 */
class DealMate_Webhooks {
	public static function init(): void {
		add_action( 'woocommerce_order_status_changed', array( __CLASS__, 'on_status_changed' ), 10, 3 );
		add_action( 'woocommerce_order_refunded', array( __CLASS__, 'on_refunded' ), 10, 1 );
		add_action( 'dealmate_retry_webhook', array( __CLASS__, 'deliver' ), 10, 3 );
	}

	private static function is_dealmate( $order_id ): bool {
		$order = wc_get_order( $order_id );
		return $order && $order->get_meta( '_dealmate_reference' );
	}

	public static function on_status_changed( $order_id, $from, $to ): void {
		if ( self::is_dealmate( $order_id ) ) {
			self::send( in_array( $to, array( 'cancelled', 'failed' ), true ) ? 'order.cancelled' : 'order.updated', array( 'order_id' => (string) $order_id, 'status' => $to ) );
		}
	}

	public static function on_refunded( $order_id ): void {
		if ( self::is_dealmate( $order_id ) ) {
			self::send( 'order.refunded', array( 'order_id' => (string) $order_id ) );
		}
	}

	public static function send( string $event, array $data ): void {
		if ( ! DealMate_Settings::is_connected() ) {
			return;
		}
		// The event id lives inside the signed body, so it can't be altered to replay an event.
		$event_id = wp_generate_uuid4();
		$body     = wp_json_encode( array_merge( array( 'event' => $event, 'event_id' => $event_id ), $data ) );
		self::deliver( $event_id, $body, 0 );
	}

	/** Delivers one event; retries up to 5 times with backoff using the same event id (idempotent). */
	public static function deliver( string $event_id, string $body, int $attempt ): void {
		$s    = DealMate_Settings::get();
		$url  = (string) ( $s['webhook_url'] ?? '' );
		$path = (string) wp_parse_url( $url, PHP_URL_PATH );
		if ( 0 !== strpos( $url, 'https://' ) && ! ( defined( 'WP_DEBUG' ) && WP_DEBUG ) ) {
			return;
		}
		$headers = array_merge(
			array( 'Content-Type' => 'application/json', 'X-DealMate-Event-Id' => $event_id ),
			DealMate_Signing::sign( $s['webhook_secret'], 'POST', $path, $body )
		);
		$res = wp_remote_post( $url, array( 'headers' => $headers, 'body' => $body, 'timeout' => 8, 'redirection' => 0 ) );
		$ok  = ! is_wp_error( $res ) && wp_remote_retrieve_response_code( $res ) < 300;
		if ( ! $ok && $attempt < 5 ) {
			wp_schedule_single_event( time() + 60 * ( 2 ** $attempt ), 'dealmate_retry_webhook', array( $event_id, $body, $attempt + 1 ) );
		}
	}
}
