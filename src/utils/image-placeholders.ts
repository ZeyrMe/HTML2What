/**
 * Shared image placeholder detection (RFC-6201 image normalize-boundary
 * migration).
 *
 * Moved verbatim from the retired legacy module `src/elements/images.ts`
 * (no forwarding shell). It is consumed by two independent boundaries:
 * - the normalize-stage image rules (`src/stages/normalize/images.ts`), and
 * - the filter-stage small-image pass (`src/stages/filter/small-images.ts`).
 *
 * The utility stays in `src/utils` so the removal stage does not have to
 * depend on the normalize stage.
 */

const b64DataUrlRegex = /^data:image\/([^;]+);base64,/;

/**
 * Check if a string is a base64 placeholder image
 */
export function isBase64Placeholder(src: string): boolean {
	// Check if it's a base64 data URL
	const match = src.match(b64DataUrlRegex);

	if (!match) {
		return false;
	}

	// Skip SVG images as they can be meaningful even when small
	if (match[1] === 'svg+xml') {
		return false;
	}

	// Check if the base64 part is too small (likely a placeholder)
	const b64starts = match[0].length;
	const b64length = src.length - b64starts;

	// If less than 133 bytes (100 bytes after base64 encoding), it's likely a placeholder
	return b64length < 133;
}
