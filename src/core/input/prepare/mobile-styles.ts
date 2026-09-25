/**
 * RFC-6201 Story D batch — input-preparation mobile media styles.
 *
 * `evaluateMobileStyles` and `applyMobileStyles` migrated verbatim from the
 * extraction session's private `_evaluateMediaQueries` / `applyMobileStyles`
 * host helpers. Behavior is unchanged:
 *
 * - Evaluation reads the live source document's CSSOM (its `styleSheets`)
 *   and collects the declarations of every `max-width` media query whose
 *   breakpoint covers the mobile width. Stylesheets whose rules cannot be
 *   read (cross-origin, or a Node environment without a CSSOM) are skipped
 *   silently; per-sheet and per-rule failures are logged only in debug
 *   mode. The working clone carries no CSSOM of its own, which is why the
 *   caller evaluates against the source document once and caches the
 *   result across attempts.
 * - Application runs on a per-attempt clone: each collected declaration is
 *   appended to the inline `style` attribute of every matching element.
 *   An invalid selector (the query throws) is logged as an error and the
 *   remaining entries still apply.
 *
 * The historical module-level `this.debug` flag became an explicit `debug`
 * parameter at the move; the algorithm itself is unchanged.
 *
 * Module constraints:
 * - No concrete DOM imports and no host globals (`window`, `document`,
 *   `DOMParser`); the documents are injected parameters.
 * - The CSSOM constructors (`CSSMediaRule`, `CSSStyleRule`) are referenced
 *   only after a `typeof` availability probe, so CSSOM-less environments
 *   (Node) degrade to an empty result exactly as before.
 */

import { MOBILE_WIDTH } from '../../../constants';

/** One mobile media-query style declaration to replay on a working clone. */
export interface MobileStyleChange {
	readonly selector: string;
	readonly styles: string;
}

/** Matches the pixel value of a `max-width` media query condition. */
const MAX_WIDTH_REGEX = /max-width[^:]*:\s*(\d+)/;

/**
 * Evaluate the live source document's media queries and collect the style
 * declarations of mobile-covering `max-width` blocks.
 *
 * Returns an empty array when the document has no CSSOM, when no covering
 * media rule exists, or when rule access is blocked (cross-origin
 * stylesheet / Node environment).
 */
export function evaluateMobileStyles(doc: Document, debug: boolean): MobileStyleChange[] {
	const mobileStyles: MobileStyleChange[] = [];

	try {
		if (!doc.styleSheets) return mobileStyles;

		// Get all styles, including inline styles
		const sheets = Array.from(doc.styleSheets).filter((sheet) => {
			try {
				// Access rules once to check validity
				sheet.cssRules;
				return true;
			} catch (e) {
				// Expected error for cross-origin stylesheets or Node.js environment
				if (e instanceof DOMException && e.name === 'SecurityError') {
					return false;
				}
				return false;
			}
		});

		// Process all sheets in a single pass
		const mediaRules = sheets.flatMap((sheet) => {
			try {
				// Check if we're in a browser environment where CSSMediaRule is available
				if (typeof CSSMediaRule === 'undefined') {
					return [];
				}

				return Array.from(sheet.cssRules).filter(
					(rule): rule is CSSMediaRule =>
						rule instanceof CSSMediaRule && rule.conditionText.includes('max-width')
				);
			} catch (e) {
				if (debug) {
					console.warn('Defuddle: Failed to process stylesheet:', e);
				}
				return [];
			}
		});

		// Process all media rules in a single pass
		mediaRules.forEach((rule) => {
			const match = rule.conditionText.match(MAX_WIDTH_REGEX);
			if (match?.[1]) {
				const maxWidth = parseInt(match[1]);

				if (MOBILE_WIDTH <= maxWidth) {
					// Batch process all style rules
					const styleRules = Array.from(rule.cssRules).filter(
						(r): r is CSSStyleRule => r instanceof CSSStyleRule
					);

					styleRules.forEach((cssRule) => {
						try {
							mobileStyles.push({
								selector: cssRule.selectorText,
								styles: cssRule.style.cssText
							});
						} catch (e) {
							if (debug) {
								console.warn('Defuddle: Failed to process CSS rule:', e);
							}
						}
					});
				}
			}
		});
	} catch (e) {
		console.error('Defuddle: Error evaluating media queries:', e);
	}

	return mobileStyles;
}

/**
 * Apply previously evaluated mobile style declarations to a working
 * document, appending each declaration to the matched elements' inline
 * `style` attribute. Entries with invalid selectors are logged and skipped.
 */
export function applyMobileStyles(doc: Document, mobileStyles: readonly MobileStyleChange[]): void {
	let appliedCount = 0;

	mobileStyles.forEach(({ selector, styles }) => {
		try {
			const elements = doc.querySelectorAll(selector);
			elements.forEach((element) => {
				element.setAttribute('style', (element.getAttribute('style') || '') + styles);
				appliedCount++;
			});
		} catch (e) {
			console.error('Defuddle', 'Error applying styles for selector:', selector, e);
		}
	});
}
