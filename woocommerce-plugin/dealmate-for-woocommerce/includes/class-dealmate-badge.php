<?php
/**
 * "Available on DealMate" store badge: a Gutenberg block (dealmate/store-badge) and the
 * [dealmate_store_badge] shortcode, both rendered on the server by the same function.
 *
 * The badge only claims availability when DealMate says the store is eligible right now (verified,
 * connected, healthy, approved). The status comes from DealMate's public badge endpoint, looked up by
 * this site's domain, and is cached briefly. Nothing secret (API secret, integration id) is used or
 * printed: the endpoint is public and the badge shows only the store's public DealMate page link.
 */

defined( 'ABSPATH' ) || exit;

class DealMate_Badge {
	const TRANSIENT = 'dealmate_badge_status';

	public static function init(): void {
		add_shortcode( 'dealmate_store_badge', array( __CLASS__, 'shortcode' ) );
		add_action( 'init', array( __CLASS__, 'register_block' ) );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'register_style' ) );
	}

	public static function register_style(): void {
		wp_register_style( 'dealmate-badge', plugins_url( 'assets/badge.css', DEALMATE_DIR . '/dealmate-for-woocommerce.php' ), array(), DEALMATE_VERSION );
	}

	public static function register_block(): void {
		if ( ! function_exists( 'register_block_type' ) ) {
			return;
		}
		wp_register_script(
			'dealmate-badge-editor',
			plugins_url( 'blocks/store-badge/editor.js', DEALMATE_DIR . '/dealmate-for-woocommerce.php' ),
			array( 'wp-blocks', 'wp-element', 'wp-components', 'wp-block-editor', 'wp-server-side-render', 'wp-i18n' ),
			DEALMATE_VERSION,
			true
		);
		register_block_type(
			DEALMATE_DIR . '/blocks/store-badge',
			array(
				'editor_script'   => 'dealmate-badge-editor',
				'render_callback' => array( __CLASS__, 'render_block' ),
			)
		);
	}

	/** @param array|string $atts */
	public static function shortcode( $atts ): string {
		$atts = shortcode_atts( array( 'style' => 'light', 'show_text' => 'yes' ), is_array( $atts ) ? $atts : array(), 'dealmate_store_badge' );
		return self::render( $atts['style'], 'no' !== $atts['show_text'] );
	}

	public static function render_block( array $attributes ): string {
		return self::render( $attributes['style'] ?? 'light', ! isset( $attributes['showText'] ) || (bool) $attributes['showText'] );
	}

	/**
	 * Returns ['active' => bool, 'url' => string|null] from DealMate's public badge endpoint.
	 * Not connected → inactive without calling out. Errors are treated as inactive (no false claim).
	 */
	public static function status(): array {
		if ( ! DealMate_Settings::is_connected() ) {
			return array( 'active' => false, 'url' => null );
		}
		$cached = get_transient( self::TRANSIENT );
		if ( is_array( $cached ) ) {
			return $cached;
		}
		$settings = DealMate_Settings::get();
		$api      = isset( $settings['api_url'] ) ? rtrim( (string) $settings['api_url'], '/' ) : '';
		$host     = wp_parse_url( home_url(), PHP_URL_HOST );
		$status   = array( 'active' => false, 'url' => null );
		if ( 0 === strpos( $api, 'https://' ) && $host ) {
			$res  = wp_remote_get( $api . '/api/public/badge?shop=' . rawurlencode( $host ), array( 'timeout' => 4, 'redirection' => 0 ) );
			$body = is_wp_error( $res ) ? null : json_decode( wp_remote_retrieve_body( $res ), true );
			if ( is_array( $body ) && true === ( $body['active'] ?? false ) && isset( $body['url'] ) && 0 === strpos( (string) $body['url'], 'https://' ) ) {
				$status = array( 'active' => true, 'url' => esc_url_raw( $body['url'] ) );
			}
		}
		// Short cache: a store that stops being eligible loses the claim within minutes.
		set_transient( self::TRANSIENT, $status, $status['active'] ? 10 * MINUTE_IN_SECONDS : 2 * MINUTE_IN_SECONDS );
		return $status;
	}

	/** Badge markup, or an empty string when the store isn't active on DealMate. */
	public static function render( string $style = 'light', bool $show_text = true ): string {
		$status = self::status();
		if ( ! $status['active'] ) {
			return '';
		}
		$style = in_array( $style, array( 'light', 'dark', 'brand' ), true ) ? $style : 'light';
		wp_enqueue_style( 'dealmate-badge' );

		$mark = '<svg class="dealmate-badge__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="8" fill="#0B6E63"/><rect x="6" y="12" width="5" height="8" rx="2" fill="#fff"/><rect x="13.5" y="12" width="5" height="8" rx="2" fill="#fff"/><rect x="21" y="12" width="5" height="8" rx="2" fill="none" stroke="#E9A23B" stroke-width="1.6" stroke-dasharray="2 1.6"/></svg>';

		$html  = '<div class="dealmate-badge dealmate-badge--' . esc_attr( $style ) . '">';
		$html .= $mark;
		$html .= '<div class="dealmate-badge__body"><strong class="dealmate-badge__title">' . esc_html__( 'Available on DealMate', 'dealmate' ) . '</strong>';
		if ( $show_text ) {
			$html .= '<span class="dealmate-badge__text">' . esc_html__( 'Join others and unlock better deals on DealMate.', 'dealmate' ) . '</span>';
		}
		$html .= '</div>';
		$html .= '<a class="dealmate-badge__cta" href="' . esc_url( $status['url'] ) . '" target="_blank" rel="noopener">' . esc_html__( 'Explore DealMate Offers', 'dealmate' ) . '</a>';
		$html .= '</div>';
		return $html;
	}

	/** Forget the cached status (on connect / disconnect). */
	public static function flush(): void {
		delete_transient( self::TRANSIENT );
	}
}
