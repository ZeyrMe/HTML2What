import {
	TAILWIND_COLORS,
	TAILWIND_SPECIAL,
	TW_COLOR_CLASS_RE,
	TW_SPECIAL_CLASS_RE,
	TW_ARBITRARY_RE
} from '../../constants';
import { hasBrowserLayout } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage SVG color resolution.
 *
 * `resolveSvgColors` (with its SVG-fallback helpers `hasStyleProp`,
 * `applySvgFallbackStyles`, and `resolveTailwindClasses`) originated in
 * `src/standardize.ts` and is now owned by the normalize stage. Its tree
 * scans use explicit local traversal while preserving the established SVG
 * behavior and call order. These helpers are used only by the
 * `resolveSvgColors` flow, so they stay private to this module. No
 * module-level debug state is involved: the moved code never read `_debug`,
 * and none was introduced.
 */

const LIGHT_DARK_RE = /light-dark\(\s*([^,]+?)\s*,\s*[^)]+?\)/g;
const CSS_VAR_RE = /var\(--([^,)]+)(?:,\s*([^)]+))?\)/;
const SVG_COLOR_ATTRS = ['fill', 'stroke', 'color', 'stop-color', 'flood-color', 'lighting-color'];

/**
 * Resolve CSS variables in SVG attributes to concrete color values.
 * In browser environments, uses getComputedStyle to resolve variables.
 * In Node/Worker environments (where CSS variables are unavailable),
 * infers colors from variable names so SVGs remain legible outside the page.
 */
export function resolveSvgColors(element: Element, doc: Document): void {
	const svgs = collectSvgRoots(element);
	if (svgs.length === 0) return;

	const defaultView = doc.defaultView;
	const canResolveStyles = hasBrowserLayout(doc);
	const resolveCache = new Map<string, string>();

	const resolveVar = (value: string, svgParent: Element | null): string => {
		// Unwrap light-dark(): use the light-mode value
		value = value.replace(LIGHT_DARK_RE, (_match, lightVal) => lightVal.trim());

		if (!value.includes('var(')) return value;

		if (canResolveStyles && defaultView) {
			const cached = resolveCache.get(value);
			if (cached) return cached;
			// Append temp div to nearest HTML ancestor (not inside SVG namespace)
			const anchor = svgParent || doc.documentElement;
			try {
				const temp = doc.createElement('div');
				temp.style.color = value;
				anchor.appendChild(temp);
				const computed = defaultView.getComputedStyle(temp).color;
				temp.remove();
				if (computed && !computed.includes('var(')) {
					resolveCache.set(value, computed);
					return computed;
				}
			} catch (e) {}
		}

		// Parse var() — use CSS fallback value if provided
		const varMatch = value.match(CSS_VAR_RE);
		if (varMatch) {
			const fallback = varMatch[2]?.trim();
			if (fallback && !fallback.includes('var(')) return fallback;

			const name = varMatch[1]?.toLowerCase();
			if (!name) return 'currentColor';

			// Try to resolve from Tailwind palette (e.g. --color-amber-600)
			const twMatch = name.match(/(?:^|-)([a-z]+)-(\d{2,3})$/);
			if (twMatch) {
				const color = twMatch[1];
				const shade = twMatch[2];
				const hex = color && shade ? TAILWIND_COLORS[color]?.[shade] : undefined;
				if (hex) return hex;
			}
			if (name.endsWith('-black')) return '#000';
			if (name.endsWith('-white')) return '#fff';

			// Semantic fallbacks
			if (name.includes('background') || name.includes('card') || name.includes('surface') || name.includes('bg')) return 'Canvas';
			if (name.includes('border') || name.includes('divider') || name.includes('separator')) return '#ccc';
			if (name.includes('muted') || name.includes('subtle') || name.includes('secondary') || name.includes('placeholder')) return '#888';
		}
		return 'currentColor';
	};

	for (const svg of svgs) {
		const svgParent = svg.parentElement;
		visitSvgSubtree(svg, el => {
			for (const attrName of SVG_COLOR_ATTRS) {
				const val = el.getAttribute(attrName);
				if (!val || (!val.includes('var(') && !val.includes('light-dark('))) continue;
				el.setAttribute(attrName, resolveVar(val, svgParent));
			}
			const style = el.getAttribute('style');
			if (style && (style.includes('var(') || style.includes('light-dark('))) {
				let resolved = style.replace(LIGHT_DARK_RE, (_match, lightVal) => lightVal.trim());
				resolved = resolved.replace(/var\(--[^,)]+(?:,\s*[^)]+)?\)/g, match => resolveVar(match, svgParent));
				el.setAttribute('style', resolved);
			}
			resolveTailwindClasses(el);
		});

		applySvgFallbackStyles(svg);
	}
}

const SVG_FILLED_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'polygon']);
const SVG_STROKE_TAGS = new Set(['line', 'polyline']);
const SVG_TEXT_TAGS = new Set(['text', 'tspan']);
const SVG_NON_RENDERED_TAGS = new Set(['defs', 'clippath', 'mask', 'pattern', 'marker']);
const GRIDLINE_STROKE_OPACITY = '0.2';

/** Check if an inline style attribute sets a specific CSS property. */
function hasStyleProp(el: Element, prop: string): boolean {
	const style = el.getAttribute('style');
	if (!style) return false;
	// Match "fill:" but not "fill-opacity:" or "fill-rule:"
	return new RegExp(`(?:^|;)\\s*${prop}\\s*:`).test(style);
}

/**
 * Local traversal helpers (RFC-6201 Story C).
 *
 * These replace root-wide selector scans (`querySelectorAll`, `closest`,
 * `querySelector`) with explicit, root-scoped, document-order traversal of
 * the element subtree. No selector queries against the document remain;
 * matching is done locally on `tagName`.
 */

/** Match `el`'s tag against the non-rendered SVG ancestor set (defs/clipPath/mask/pattern/marker). */
function isNonRenderedSvgTag(el: Element): boolean {
	return el.tagName === 'clipPath' || SVG_NON_RENDERED_TAGS.has(el.tagName.toLowerCase());
}

/** Collect `<svg>` roots in document order within `root`'s subtree (root itself excluded, matching `querySelectorAll`). */
function collectSvgRoots(root: Element): Element[] {
	const found: Element[] = [];
	forEachDescendantInDocOrder(root, el => {
		if (el.tagName.toLowerCase() === 'svg') found.push(el);
	});
	return found;
}

/** Visit `root` and each descendant in document order. */
function visitSvgSubtree(root: Element, visit: (el: Element) => void): void {
	visit(root);
	forEachDescendantInDocOrder(root, visit);
}

/** Depth-first, document-order traversal of `root`'s descendants (root itself not visited). */
function forEachDescendantInDocOrder(root: Element, visit: (el: Element) => void): void {
	const stack: Element[] = [];
	pushChildrenReversed(root, stack);
	while (stack.length > 0) {
		const el = stack.pop();
		if (!el) break;
		visit(el);
		pushChildrenReversed(el, stack);
	}
}

/** Push `parent`'s children onto the stack in reverse order so pops yield document order. */
function pushChildrenReversed(parent: Element, stack: Element[]): void {
	const children = parent.children;
	for (let i = children.length - 1; i >= 0; i--) {
		const child = children.item(i);
		if (child) stack.push(child);
	}
}

/**
 * Apply fallback fill/stroke to SVG elements that have class attributes
 * but lost their CSS-based styling. Only triggers when at least one
 * filled shape element has a class but no fill — indicating CSS was lost.
 * Elements inside <defs>, <clipPath>, etc. are skipped.
 */
function applySvgFallbackStyles(svg: Element): void {
	if (svgSubtreeHasStyle(svg)) return;

	let hasUnstyled = false;
	forEachSvgDescendant(svg, false, (el, nonRendered) => {
		if (hasUnstyled) return;
		const tag = el.tagName.toLowerCase();
		if (!SVG_FILLED_TAGS.has(tag)) return;
		if (!el.getAttribute('class')) return;
		if (nonRendered) return;
		if (el.hasAttribute('fill') || hasStyleProp(el, 'fill')) return;
		hasUnstyled = true;
	});
	if (!hasUnstyled) return;

	forEachSvgDescendant(svg, false, (el, nonRendered) => {
		const tag = el.tagName.toLowerCase();
		const isFilled = SVG_FILLED_TAGS.has(tag);
		const isStroke = SVG_STROKE_TAGS.has(tag);
		const isText = SVG_TEXT_TAGS.has(tag);
		if (!isFilled && !isStroke && !isText) return;
		if (!el.getAttribute('class')) return;
		if (nonRendered) return;

		if (isText) {
			if (!el.hasAttribute('fill') && !hasStyleProp(el, 'fill')) {
				el.setAttribute('fill', 'currentColor');
			}
			return;
		}

		const hasFill = el.hasAttribute('fill') && el.getAttribute('fill') !== 'none';
		const hasStrokeAttr = el.hasAttribute('stroke') || hasStyleProp(el, 'stroke');

		if (isFilled && !el.hasAttribute('fill') && !hasStyleProp(el, 'fill')) {
			el.setAttribute('fill', 'none');
		}

		if (!hasStrokeAttr) {
			if (isStroke) {
				el.setAttribute('stroke', 'currentColor');
				if (!el.hasAttribute('stroke-opacity')) {
					el.setAttribute('stroke-opacity', GRIDLINE_STROKE_OPACITY);
				}
			} else if (isFilled && !hasFill) {
				const d = el.getAttribute('d') || '';
				const isClosed = /Z\s*$/i.test(d.trim());
				if (!isClosed) {
					el.setAttribute('stroke', 'currentColor');
				}
			}
		}
	});
}

/**
 * Traverse `svg`'s descendants in document order, tracking whether each
 * element is inside (or is itself) a non-rendered ancestor
 * (defs/clipPath/mask/pattern/marker) — the local equivalent of `closest`.
 */
function forEachSvgDescendant(
	svg: Element,
	nonRendered: boolean,
	visit: (el: Element, nonRendered: boolean) => void
): void {
	for (const child of Array.from(svg.children)) {
		const childNonRendered = nonRendered || isNonRenderedSvgTag(child);
		visit(child, childNonRendered);
		forEachSvgDescendant(child, childNonRendered, visit);
	}
}

/** Local check whether any `<style>` element exists in the SVG subtree. */
function svgSubtreeHasStyle(svg: Element): boolean {
	let found = false;
	forEachDescendantInDocOrder(svg, el => {
		if (el.tagName.toLowerCase() === 'style') found = true;
	});
	return found;
}

function resolveTailwindClasses(el: Element): void {
	const className = el.getAttribute('class');
	if (!className) return;

	const tokens = className.split(/\s+/);
	const keep: string[] = [];
	const styles: string[] = [];

	for (const token of tokens) {
		let match = token.match(TW_COLOR_CLASS_RE);
		if (match) {
			const [, prop, color, shade, opacity] = match;
			const hex = color && shade ? TAILWIND_COLORS[color]?.[shade] : undefined;
			if (prop && hex) {
				if (opacity) {
					const a = parseInt(opacity) / 100;
					const r = parseInt(hex.slice(1, 3), 16);
					const g = parseInt(hex.slice(3, 5), 16);
					const b = parseInt(hex.slice(5, 7), 16);
					el.setAttribute(prop, `rgba(${r},${g},${b},${a})`);
				} else {
					el.setAttribute(prop, hex);
				}
				continue;
			}
		}

		match = token.match(TW_SPECIAL_CLASS_RE);
		if (match) {
			const prop = match[1];
			const special = match[2] ? TAILWIND_SPECIAL[match[2]] : undefined;
			if (prop && special) {
				el.setAttribute(prop, special);
				continue;
			}
		}

		match = token.match(TW_ARBITRARY_RE);
		const arbitraryValue = match?.[1];
		if (arbitraryValue && !arbitraryValue.startsWith('#') && !arbitraryValue.startsWith('rgb') && !arbitraryValue.startsWith('hsl')) {
			styles.push(`font-size:${arbitraryValue}`);
			continue;
		}

		if (token === 'font-semibold') { styles.push('font-weight:600'); continue; }
		if (token === 'font-bold') { styles.push('font-weight:700'); continue; }
		if (token === 'font-medium') { styles.push('font-weight:500'); continue; }
		if (token === 'font-mono') { styles.push('font-family:monospace'); continue; }

		keep.push(token);
	}

	if (keep.length === tokens.length) return; // nothing changed

	if (keep.length > 0) {
		el.setAttribute('class', keep.join(' '));
	} else {
		el.removeAttribute('class');
	}

	if (styles.length > 0) {
		const existing = el.getAttribute('style') || '';
		const sep = existing && !existing.endsWith(';') ? ';' : '';
		el.setAttribute('style', existing + sep + styles.join(';'));
	}
}
