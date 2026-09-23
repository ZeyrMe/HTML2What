/**
 * RFC-4405 Story C — unified callout recover handler.
 *
 * One `recover`-stage handler for the callout family (GitHub markdown
 * alerts, Bootstrap alerts, Obsidian publish callouts, Hugo/Docsy
 * admonitions, callout asides). It reuses the Story C evidence reader for
 * candidate detection, maps the page type/title/content onto the closed
 * callout kind vocabulary and rebuilds the standardized
 * `<div class="callout" data-callout="…">` shape the markdown exporter
 * consumes — byte-compatible with the legacy `standardizeCallouts` output.
 *
 * Scope guards (mirroring the math/code/media/footnotes family handlers):
 * - Closed kind mapping: unknown page types degrade to `note` with a
 *   structured `NORMALIZE_CALLOUT_UNKNOWN_KIND` diagnostic — never
 *   silently, never as a free-form type string.
 * - Explicit-title priority: title element → `data-callout-title` →
 *   capitalized default kind (the Obsidian title element wins).
 * - Visual classes are evidence only: the produced element carries exactly
 *   the standardized shape (`callout`/`callout-title`/`callout-title-inner`/
 *   `callout-content`, `data-callout`, `data-callout-fold`); no page class
 *   name enters the output as semantics.
 * - Obsidian collapsed content survives: fold classes are consumed into
 *   `data-callout-fold`, `.callout-fold` is detached and inline
 *   `display:none` on the content is stripped so the hidden-element filter
 *   never deletes collapsed content.
 * - All DOM reads/writes go through the injected RFC-4201
 *   `context.adapter`; no concrete linkedom/JSDOM types, no host globals,
 *   no exporter or Profile surface.
 * - Idempotent: converted elements no longer match any source shape
 *   (structural idempotency, same as the legacy pass); a repeated walk
 *   reports zero changes.
 * - Fail-closed: reader failures and thrown errors return
 *   `status: 'failed'` + `PIPELINE_RECOVER_FAILED` and keep the original
 *   subtree untouched; user-shaped input never throws.
 * - Every converted/kept callout element is returned as a `verbatim`
 *   protection marker so later filter steps cannot delete it.
 * - Engine-internal; not exported from `src/node.ts` (the public entry) (the family switch
 *   lives in `src/stages/recover/callouts.ts`).
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DiagnosticRecord } from '../../diagnostics/catalog';
import type { ProvenanceInput } from '../../diagnostics/provenance';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	HandlerDefinition,
	HandlerProtectionMarker,
	HandlerResult,
} from '../contracts';
import { readCalloutEvidence } from './evidence-reader';
import type { CalloutEvidence } from './evidence-contracts';

// ---------------------------------------------------------------------------
// Handlers-local helpers
// ---------------------------------------------------------------------------

function isElement(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

function classTokens(element: DomElement): readonly string[] {
	const raw = element.attributes['class'];
	if (raw === undefined || raw === '') return [];
	return raw.trim().split(/\s+/);
}

function hasClassToken(element: DomElement, token: string): boolean {
	return classTokens(element).includes(token);
}

function failedResult(causeKind: string): HandlerResult {
	return {
		changed: false,
		status: 'failed',
		diagnostics: [{ code: 'PIPELINE_RECOVER_FAILED', details: { causeKind } }],
		provenance: [],
		protectedElements: [],
	};
}

// ---------------------------------------------------------------------------
// Standardized-shape construction (adapter-only)
// ---------------------------------------------------------------------------

/** Create `<div class="callout" data-callout=kind>` with title + content. */
function createStandardizedCallout(
	adapter: DomAdapter,
	evidence: CalloutEvidence,
): { callout: DomElement; content: DomElement } {
	const callout = adapter.createElement('div');
	adapter.setAttribute(callout, 'class', 'callout');
	adapter.setAttribute(callout, 'data-callout', evidence.kind);
	if (evidence.fold !== undefined) {
		adapter.setAttribute(callout, 'data-callout-fold', evidence.fold === 'collapsed' ? '-' : '+');
	}

	const titleDiv = adapter.createElement('div');
	adapter.setAttribute(titleDiv, 'class', 'callout-title');
	const titleInner = adapter.createElement('div');
	adapter.setAttribute(titleInner, 'class', 'callout-title-inner');
	adapter.appendChild(titleInner, adapter.createTextNode(evidence.title));
	adapter.appendChild(titleDiv, titleInner);
	adapter.appendChild(callout, titleDiv);

	const contentDiv = adapter.createElement('div');
	adapter.setAttribute(contentDiv, 'class', 'callout-content');
	adapter.appendChild(callout, contentDiv);

	return { callout, content: contentDiv };
}

/** Move all child nodes of `source` into `target` (document order). */
function transferChildren(adapter: DomAdapter, source: DomElement, target: DomElement): void {
	// `childNodes` is a snapshot; the real-DOM append below moves each node
	// out of `source` one at a time, so iterate the frozen snapshot.
	for (const child of source.childNodes) {
		adapter.appendChild(target, child);
	}
}

/** Strip inline `display:none` from a style attribute value. */
function stripHiddenStyle(style: string): string {
	return style.replace(/display\s*:\s*none\s*;?/gi, '').trim();
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

/**
 * The unified callout recover handler. Must run in the `recover` stage,
 * before hidden-element and class-based removals — that is when `.alert`
 * and similar visual classes are still observable and collapsed callout
 * content has not been deleted by the hidden filter yet.
 */
export const calloutRecoverHandler: HandlerDefinition = {
	id: 'callout.recover',
	version: '0.1.0',
	stage: 'recover',
	applies(node): boolean {
		// Cheap and read-only: only the element's own attribute snapshot.
		const classes = classTokens(node);
		if (classes.includes('markdown-alert')) return true;
		// Obsidian fold handling applies even though Obsidian callouts carry
		// `data-callout` natively — only the *standardized* shape is excluded.
		if (
			classes.includes('callout') &&
			(classes.includes('is-collapsible') || classes.includes('is-collapsed'))
		) {
			return true;
		}
		// Already standardized (a previous conversion of this family).
		if (node.attributes['data-callout'] !== undefined) return false;
		if (classes.includes('admonition')) return true;
		if (classes.includes('alert')) {
			return classes.some(token => token.startsWith('alert-'));
		}
		return node.tagName === 'aside' && classes.some(token => token.startsWith('callout'));
	},
	run(node, context): HandlerResult {
		try {
			const adapter = context.adapter;
			const scan = readCalloutEvidence(node);
			if (!scan.ok) {
				return failedResult(`callout-evidence-${scan.error.code}`);
			}
			const evidence = scan.value.candidate;
			if (evidence === undefined) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const diagnostics: DiagnosticRecord[] = [];
			const protectedElements: HandlerProtectionMarker[] = [];
			let changed = false;

			if (evidence.kindDegraded) {
				diagnostics.push({
					code: 'NORMALIZE_CALLOUT_UNKNOWN_KIND',
					details: { rawType: evidence.rawType },
				});
			}

			if (evidence.source === 'obsidian') {
				// In-place fold normalization: consume the fold classes into
				// `data-callout-fold` (keep an existing Obsidian value), detach
				// the fold icon and un-hide collapsed content.
				const classes = classTokens(node).filter(
					token => token !== 'is-collapsed' && token !== 'is-collapsible',
				);
				adapter.setAttribute(node, 'class', classes.join(' '));
				if (node.attributes['data-callout-fold'] === undefined) {
					adapter.setAttribute(
						node,
						'data-callout-fold',
						evidence.fold === 'collapsed' ? '-' : '+',
					);
				}
				changed = true;

				// Detach `.callout-fold` icons (pure decoration).
				const foldIcons = collectDescendants(node, child =>
					hasClassToken(child, 'callout-fold'),
				);
				for (const icon of foldIcons) {
					const parent = icon.parent;
					if (parent !== null) {
						adapter.removeChild(parent, icon);
					}
				}

				// The browser may apply inline display:none to the content of
				// a collapsed callout — strip it so the hidden-element filter
				// cannot delete collapsed content.
				const contents = collectDescendants(node, child =>
					hasClassToken(child, 'callout-content'),
				);
				for (const content of contents) {
					const style = content.attributes['style'];
					if (style === undefined) continue;
					const cleaned = stripHiddenStyle(style);
					if (cleaned !== style) {
						if (cleaned === '') adapter.removeAttribute(content, 'style');
						else adapter.setAttribute(content, 'style', cleaned);
					}
				}

				protectedElements.push({ element: node, reason: 'verbatim' });
			} else {
				// Standardize into the canonical shape. Fail closed on a
				// detached root before any mutation: there is nothing to
				// replace the candidate into, so the subtree must stay untouched.
				const parent = node.parent;
				if (parent === null) {
					return failedResult('callout-detached-root');
				}

				const contentSource = evidence.contentElement ?? node;
				// Detach the explicit title element first so it never leaks
				// into the transferred content (legacy parity).
				const titleElement = evidence.titleElement;
				if (titleElement !== undefined && titleElement.parent !== null) {
					adapter.removeChild(titleElement.parent, titleElement);
				}

				const { callout, content } = createStandardizedCallout(adapter, evidence);
				transferChildren(adapter, contentSource, content);
				adapter.replaceChild(parent, callout, node);

				protectedElements.push({ element: callout, reason: 'verbatim' });
				changed = true;
			}

			const provenance: ProvenanceInput = {
				source: 'dom',
				stage: 'recover',
				status: 'reconstructed',
				handlerId: calloutRecoverHandler.id,
				evidence: [
					{
						kind: 'handler-output',
						summary: `source=${evidence.source} kind=${evidence.kind} title=${evidence.titleSource}${evidence.kindDegraded ? ' degraded' : ''}`,
						truncated: false,
					},
				],
			};

			return {
				changed,
				status: 'applied',
				diagnostics,
				provenance: [provenance],
				protectedElements,
			};
		} catch {
			// Total handler: recoverable conditions never throw.
			return failedResult('callout-handler-threw');
		}
	},
};

/** All descendant elements matching `predicate` (document order, bounded). */
function collectDescendants(
	root: DomElement,
	predicate: (element: DomElement) => boolean,
): readonly DomElement[] {
	const found: DomElement[] = [];
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		const elementChildren: DomElement[] = [];
		for (const child of current.childNodes) {
			if (!isElement(child)) continue;
			elementChildren.push(child);
		}
		for (let index = elementChildren.length - 1; index >= 0; index -= 1) {
			const child = elementChildren[index];
			if (child === undefined) continue;
			if (predicate(child)) found.push(child);
			stack.push(child);
		}
	}
	return found;
}
