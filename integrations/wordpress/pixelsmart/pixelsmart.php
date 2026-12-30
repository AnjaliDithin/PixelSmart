<?php
/**
 * Plugin Name: PixelSmart Image Optimizer
 * Description: Universal image optimization for WordPress with true local Imagick/GD processing and optional PixelSmart Cloud API delivery.
 * Version: 0.2.0
 * Requires at least: 6.0
 * Requires PHP: 8.0
 * Author: PixelSmart
 * Plugin URI: https://pixelsmart.vercel.app
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: pixelsmart
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'PIXELSMART_OPTION_KEY', 'pixelsmart_settings' );

/** Only these source types are converted; GIFs (animation), PDFs and others are left alone. */
define( 'PIXELSMART_SOURCE_MIMES', array( 'image/jpeg', 'image/png' ) );

function pixelsmart_default_settings(): array {
	return array(
		'mode'          => 'local', // 'local' (never uploads externally) or 'cloud'
		'quality'       => 80,
		'generate_webp' => true,
		'generate_avif' => false,
		'api_endpoint'  => 'https://pixelsmart.vercel.app',
		'api_key'       => '',
	);
}

function pixelsmart_get_settings(): array {
	$saved = get_option( PIXELSMART_OPTION_KEY, array() );
	return wp_parse_args( is_array( $saved ) ? $saved : array(), pixelsmart_default_settings() );
}

function pixelsmart_detect_local_capabilities(): array {
	$imagick = extension_loaded( 'imagick' ) && class_exists( 'Imagick' );
	$gd      = extension_loaded( 'gd' ) && function_exists( 'imagewebp' );
	return array(
		'imagick' => $imagick,
		'gd'      => $gd,
		'avif'    => $imagick && method_exists( 'Imagick', 'queryFormats' ) && in_array( 'AVIF', \Imagick::queryFormats(), true ),
		'webp'    => $imagick || $gd,
	);
}

/**
 * Local server-side WebP conversion using WP's image editor (Imagick/GD).
 * Does NOT make any external network requests.
 */
function pixelsmart_process_locally( array $metadata, int $attachment_id ): array {
	$settings = pixelsmart_get_settings();
	if ( empty( $settings['generate_webp'] ) ) {
		return $metadata;
	}

	if ( ! in_array( get_post_mime_type( $attachment_id ), PIXELSMART_SOURCE_MIMES, true ) ) {
		return $metadata;
	}

	$file = get_attached_file( $attachment_id );
	if ( ! $file || ! file_exists( $file ) ) {
		return $metadata;
	}

	$editor = wp_get_image_editor( $file );
	if ( is_wp_error( $editor ) ) {
		return $metadata;
	}

	$editor->set_quality( absint( $settings['quality'] ) );
	$webp_path = preg_replace( '/\.[^.]+$/', '.webp', $file );
	if ( $webp_path && $webp_path !== $file ) {
		$saved = $editor->save( $webp_path, 'image/webp' );
		if ( ! is_wp_error( $saved ) ) {
			update_post_meta( $attachment_id, '_pixelsmart_local_webp', wp_basename( $saved['path'] ) );
		}
	}

	return $metadata;
}

add_filter(
	'wp_generate_attachment_metadata',
	function ( $metadata, $attachment_id ) {
		// Other plugins can pass unexpected values here; never break the upload.
		if ( ! is_array( $metadata ) ) {
			return $metadata;
		}
		$settings = pixelsmart_get_settings();
		if ( 'local' === $settings['mode'] ) {
			return pixelsmart_process_locally( $metadata, absint( $attachment_id ) );
		}
		// Cloud mode requires explicit API endpoint + key configuration.
		return $metadata;
	},
	10,
	2
);

/**
 * Remove the generated WebP when its attachment is deleted, so no orphan files are left behind.
 */
add_action(
	'delete_attachment',
	function ( $attachment_id ) {
		$webp_name = get_post_meta( absint( $attachment_id ), '_pixelsmart_local_webp', true );
		$file      = get_attached_file( absint( $attachment_id ) );
		if ( ! $webp_name || ! $file ) {
			return;
		}
		$webp_path = trailingslashit( dirname( $file ) ) . wp_basename( $webp_name );
		if ( '.webp' === substr( $webp_path, -5 ) && file_exists( $webp_path ) ) {
			wp_delete_file( $webp_path );
		}
	}
);
