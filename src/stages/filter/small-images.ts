import { hasBrowserLayout, logDebug } from '../../utils';
import { getClassName } from '../../utils/dom';
import { isBase64Placeholder } from '../../utils/image-placeholders';

// Removal-local heuristic (RFC-6201): an alt text containing a LaTeX
// command (e.g. `\frac`) marks a math/equation image, which must survive
// small-image removal. Local copy of the retired `math.base` export —
// same shape as the one in `src/handlers/math/evidence-reader.ts`.
const LOOKS_LIKE_LATEX_RE = /\\[a-zA-Z]{2,}/;

const STYLE_WIDTH_PATTERN = /width\s*:\s*(\d+)/;
const STYLE_HEIGHT_PATTERN = /height\s*:\s*(\d+)/;
// Matches width hints in CDN image URLs: ?w=48, &width=48, /w:48/, /width:48/
const URL_WIDTH_PATTERN = /(?:width[=:/]|[/,?&]w[_:=])(\d+)/;

export function getElementIdentifier(element: Element): string | null {
	// Try to create a unique identifier using various attributes
	if (element.tagName.toLowerCase() === 'img') {
		// For lazy-loaded images, use data-src as identifier if available
		const dataSrc = element.getAttribute('data-src');
		if (dataSrc) return `src:${dataSrc}`;

		const src = element.getAttribute('src') || '';
		const srcset = element.getAttribute('srcset') || '';
		const dataSrcset = element.getAttribute('data-srcset');

		if (src) return `src:${src}`;
		if (srcset) return `srcset:${srcset}`;
		if (dataSrcset) return `srcset:${dataSrcset}`;
	}

	const id = element.id || '';
	const className = getClassName(element);
	const viewBox = element.tagName.toLowerCase() === 'svg' ? element.getAttribute('viewBox') || '' : '';

	if (id) return `id:${id}`;
	if (viewBox) return `viewBox:${viewBox}`;
	if (className) return `class:${className}`;

	return null;
}

// RFC-6201 Story C: module-private root-scoped, static, document-order DFS
// replacing selector-engine scans. The walk snapshots childNodes before
// descending so later mutation cannot affect traversal order.
function collectImgSvgElements(root: Document | Element): Element[] {
	const found: Element[] = [];
	const visit = (node: Node): void => {
		if (node.nodeType === 1) {
			const tag = (node as Element).tagName.toLowerCase();
			if (tag === 'img' || tag === 'svg') found.push(node as Element);
		}
		for (const child of Array.from(node.childNodes)) visit(child);
	};
	visit(root);
	return found;
}

// Local ancestor walk (RFC-6201) replacing closest() — walks
// parentElement only, never crossing into other documents or shadow roots.
function hasElementAncestor(element: Element, tagName: string): boolean {
	let parent = element.parentElement;
	while (parent) {
		if (parent.tagName.toLowerCase() === tagName.toLowerCase()) return true;
		parent = parent.parentElement;
	}
	return false;
}

// Find small IMG and SVG elements
export function findSmallImages(doc: Document, debug: boolean): Set<string> {
	const MIN_DIMENSION = 33;
	const smallImages = new Set<string>();
	let processedCount = 0;

	const elements = collectImgSvgElements(doc);
	const defaultView = doc.defaultView;
	const canMeasureLayout = hasBrowserLayout(doc);

	for (const element of elements) {
		const attrWidth = parseInt(element.getAttribute('width') || '0');
		const attrHeight = parseInt(element.getAttribute('height') || '0');

		// For SVGs, use viewBox dimensions as fallback when no explicit width/height
		let viewBoxWidth = 0, viewBoxHeight = 0;
		if (element.tagName.toLowerCase() === 'svg') {
			const viewBox = element.getAttribute('viewBox');
			if (viewBox) {
				const parts = viewBox.split(/[\s,]+/);
				if (parts.length === 4) {
					viewBoxWidth = parseFloat(parts[2] ?? '') || 0;
					viewBoxHeight = parseFloat(parts[3] ?? '') || 0;
				}
			}
		}

		// Check inline style dimensions
		const style = element.getAttribute('style') || '';
		const styleWidth = parseInt(style.match(STYLE_WIDTH_PATTERN)?.[1] || '0');
		const styleHeight = parseInt(style.match(STYLE_HEIGHT_PATTERN)?.[1] || '0');

		// Use getComputedStyle and getBoundingClientRect only in browser
		let computedWidth = 0, computedHeight = 0;
		if (canMeasureLayout && defaultView) {
			try {
				const cs = defaultView.getComputedStyle(element);
				computedWidth = parseInt(cs.width) || 0;
				computedHeight = parseInt(cs.height) || 0;
			} catch (e) {}
			try {
				const rect = element.getBoundingClientRect();
				if (rect.width > 0) computedWidth = computedWidth || rect.width;
				if (rect.height > 0) computedHeight = computedHeight || rect.height;
			} catch (e) {}
		}

		const widths = [attrWidth, styleWidth, computedWidth, viewBoxWidth].filter(d => d > 0);
		const heights = [attrHeight, styleHeight, computedHeight, viewBoxHeight].filter(d => d > 0);

		// Fallback: when no explicit dimensions, check srcset 1x URL width hint.
		// Images served at ≤32px via CDN params (e.g. ?w=32 1x) are icons.
		if (widths.length === 0 && heights.length === 0 && element.tagName.toLowerCase() === 'img') {
			const srcset = element.getAttribute('srcset') || '';
			// Find the 1x descriptor entry (or the smallest width descriptor)
			const oneXMatch = srcset.match(/(\S+)\s+1x/);
			if (oneXMatch) {
				const urlWidth = parseInt(oneXMatch[1]?.match(URL_WIDTH_PATTERN)?.[1] || '0');
				if (urlWidth > 0) widths.push(urlWidth);
			}
		}

		if (widths.length > 0 || heights.length > 0) {
			const effectiveWidth = widths.length > 0 ? Math.min(...widths) : Infinity;
			const effectiveHeight = heights.length > 0 ? Math.min(...heights) : Infinity;

			if (effectiveWidth < MIN_DIMENSION || effectiveHeight < MIN_DIMENSION) {
				// Skip math/equation images
				if (element.tagName.toLowerCase() === 'img') {
					const alt = element.getAttribute('alt') || '';
					if (LOOKS_LIKE_LATEX_RE.test(alt)) continue;
					if (element.classList.contains('latex') || element.classList.contains('tex')) continue;
					if (element.getAttribute('data-latex') || element.getAttribute('data-math')) continue;
					// RFC-4402 Story C: images the math.recover handler kept as
				// `fallback-image` markers must survive — the handler already
				// decided no source was recoverable and the image stays.
					if (element.getAttribute('data-defuddle-math') !== null) continue;
				}

				const identifier = getElementIdentifier(element);
				if (identifier) {
					smallImages.add(identifier);
					processedCount++;
				}
			}
		}
	}

	logDebug(debug, 'Found small elements:', processedCount);
	return smallImages;
}

export function removeSmallImages(doc: Document, smallImages: Set<string>, debug: boolean) {
	let removedCount = 0;

	// Static, document-order local snapshot; removal order preserved
	// (all img candidates first, then svg).
	const snapshot = collectImgSvgElements(doc);
	(['img', 'svg'] as const).forEach(tag => {
		for (const element of snapshot) {
			if (element.tagName.toLowerCase() !== tag) continue;
			// Remove images with no source information at all (broken/empty images)
			// or unresolvable base64 placeholder images (e.g. lazy-loaded images
			// where JS never ran to inject the real URL)
			if (tag === 'img') {
				const src = element.getAttribute('src') || '';
				const hasAltSrc =
					element.getAttribute('srcset') ||
					element.getAttribute('data-src') ||
					element.getAttribute('data-srcset') ||
					element.getAttribute('data-lazy-src') ||
					element.getAttribute('data-original');
				if (!src && !hasAltSrc) {
					element.remove();
					removedCount++;
					continue;
				}
				// Base64 placeholder with no alternative source — unresolvable.
				// Skip images inside <picture>; the picture transform will
				// resolve them from <source> srcsets.
				if (!hasAltSrc && !hasElementAncestor(element, 'picture') && isBase64Placeholder(src)) {
					element.remove();
					removedCount++;
					continue;
				}
			}
			const identifier = getElementIdentifier(element);
			if (identifier && smallImages.has(identifier)) {
				element.remove();
				removedCount++;
			}
		}
	});

	logDebug(debug, 'Removed small elements:', removedCount);
}
