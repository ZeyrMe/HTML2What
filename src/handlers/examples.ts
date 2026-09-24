/**
 * RFC-4201 Story C — example handler adapters.
 *
 * Two example handlers extracted from existing standardize/element logic
 * (callout recovery, permalink-anchor removal) and re-expressed against the
 * Story A ABI (`HandlerDefinition`/`HandlerContext`/`HandlerResult`).
 *
 * Scope guards (RFC-4201 Story C):
 * - These handlers run OFF the production path. Nothing in the current
 *   pipeline imports this module; no registry, wiring, or replacement of
 *   `standardize.ts` / `elements/*` happens here.
 * - `applies` is read-only and cheap: it inspects only the passed element's
 *   own tag/attribute snapshot, performs no traversal, and never touches
 *   `context.adapter` write operations.
 * - `run` mutates only the passed working subtree, and only through the
 *   injected `context.adapter`; it never reaches concrete DOM classes, host
 *   globals, `fetch`, storage, or exporters.
 * - Both handlers are backend-agnostic by construction: they observe the
 *   structural `DomElement` port only, so linkedom, JSDOM, happy-dom, or any
 *   adapter that satisfies the ABI contract is structurally interchangeable.
 * - No `any`, no type-escape assertions, no metaprogramming.
 */

import type {
	DiagnosticRecord
} from '../diagnostics/catalog';
import type { ProvenanceInput } from '../diagnostics/provenance';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	HandlerDefinition,
	HandlerResult
} from './contracts';

// ---------------------------------------------------------------------------
// Shared pure helpers
// ---------------------------------------------------------------------------

/** Split a static class attribute snapshot into tokens. */
function classTokens(element: DomElement): readonly string[] {
	const raw = element.attributes['class'];
	if (raw === undefined || raw === '') return [];
	return raw.trim().split(/\s+/);
}

/** Narrow a node to the element view; textual nodes return `undefined`. */
function asElement(node: DomNode): DomElement | undefined {
	return node.nodeKind === 'element' ? node : undefined;
}

/** Build a clean, empty `HandlerResult`. */
function cleanResult(changed: boolean, status: 'applied' | 'skipped'): HandlerResult {
	return {
		changed,
		status,
		diagnostics: [],
		provenance: []
	};
}

// ---------------------------------------------------------------------------
// Example 1 — recover: GitHub markdown alert → standardized callout
//
// Extracted from the retired legacy callout pass: a
// `div.markdown-alert` is recovered into the canonical
// `div[data-callout] > .callout-title + .callout-content` shape before
// selector removal strips `.markdown-alert` blocks.
// ---------------------------------------------------------------------------

/** Recover the alert type from `markdown-alert-<type>` classes. */
function githubAlertType(element: DomElement): string {
	for (const token of classTokens(element)) {
		if (token.startsWith('markdown-alert-') && token !== 'markdown-alert') {
			return token.slice('markdown-alert-'.length);
		}
	}
	return 'note';
}

/** Title text for an alert type: capitalized type name. */
function capitalized(type: string): string {
	if (type === '') return type;
	return type.charAt(0).toUpperCase() + type.slice(1);
}

/**
 * Build the standardized callout structure through the injected adapter:
 * `div.callout[data-callout] > div.callout-title > div.callout-title-inner
 * > text` plus a `div.callout-content` for reparented children.
 */
function buildCallout(
	adapter: DomAdapter,
	type: string,
	title: string
): { readonly callout: DomElement; readonly content: DomElement } {
	const callout = adapter.createElement('div');
	adapter.setAttribute(callout, 'data-callout', type);
	adapter.setAttribute(callout, 'class', 'callout');

	const titleDiv = adapter.createElement('div');
	adapter.setAttribute(titleDiv, 'class', 'callout-title');
	const titleInner = adapter.createElement('div');
	adapter.setAttribute(titleInner, 'class', 'callout-title-inner');
	adapter.appendChild(titleInner, adapter.createTextNode(title));
	adapter.appendChild(titleDiv, titleInner);
	adapter.appendChild(callout, titleDiv);

	const content = adapter.createElement('div');
	adapter.setAttribute(content, 'class', 'callout-content');
	adapter.appendChild(callout, content);

	return { callout, content };
}

/** Whether an element is the GitHub alert's icon/title row. */
function isMarkdownAlertTitle(element: DomElement): boolean {
	return classTokens(element).includes('markdown-alert-title');
}

/**
 * Example recover handler: recover GitHub markdown alerts into the canonical
 * callout shape. Mirrors the GitHub branch of the retired legacy callout pass.
 */
export const githubAlertRecoverHandler: HandlerDefinition = {
	id: 'example.github-alert-recover',
	version: '0.1.0',
	stage: 'recover',
	applies(node): boolean {
		if (node.tagName !== 'div') return false;
		return classTokens(node).includes('markdown-alert');
	},
	run(node, context): HandlerResult {
		const parent = node.parent;
		if (parent === null) {
			return cleanResult(false, 'skipped');
		}

		const type = githubAlertType(node);
		const title = capitalized(type);
		const { callout, content } = buildCallout(context.adapter, type, title);

		// Reparent children into `.callout-content`, skipping the icon/title
		// row (mirroring the removal of `.markdown-alert-title` upstream).
		// `node.childNodes` is a static snapshot, so iterating while
		// reparenting is safe; reparenting detaches from `node`.
		for (const child of node.childNodes) {
			const childElement = asElement(child);
			if (childElement !== undefined && isMarkdownAlertTitle(childElement)) {
				context.adapter.removeChild(node, child);
				continue;
			}
			context.adapter.appendChild(content, child);
		}

		context.adapter.replaceChild(parent, callout, node);

		const diagnostic: DiagnosticRecord = {
			code: 'NORMALIZE_CALLOUT_CONVERTED',
			details: { kind: `markdown-alert-${type}` }
		};
		const provenance: ProvenanceInput = {
			source: 'dom',
			stage: 'recover',
			status: 'reconstructed',
			handlerId: githubAlertRecoverHandler.id
		};
		return {
			changed: true,
			status: 'applied',
			diagnostics: [diagnostic],
			provenance: [provenance]
		};
	}
};

// ---------------------------------------------------------------------------
// Example 2 — normalize: remove permalink anchors from headings
//
// Extracted from `removePermalinkAnchors` / `isPermalinkAnchor`
// (src/stages/normalize/headings.ts): heading-internal anchors whose only purpose is
// navigation (`#fragment` hrefs, permalink classes, lone symbols) are
// dropped so the heading text survives Markdown export cleanly.
// ---------------------------------------------------------------------------

/** Heading tag names the handler recognizes. */
const HEADING_TAGS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** Pure port of `isPermalinkAnchor` over the structural element view. */
function isPermalinkAnchor(node: DomElement): boolean {
	if (node.tagName !== 'a') return false;
	const href = node.attributes['href'] ?? '';
	const title = (node.attributes['title'] ?? '').toLowerCase();
	const className = (node.attributes['class'] ?? '').toLowerCase();
	const text = node.textContent.trim();

	if (href.startsWith('#')) return true;
	if (title.includes('permalink')) return true;
	if (
		className.includes('permalink') ||
		className.includes('heading-anchor') ||
		className.includes('anchor-link')
	) {
		return true;
	}
	if (/^[#¶§🔗\uFEFF]$/.test(text)) return true;
	return false;
}

/**
 * Example normalize handler: remove permalink anchors anywhere inside a
 * heading. Mirrors `removePermalinkAnchors` but works on the structural
 * `DomElement` port through the injected adapter only.
 */
export const headingPermalinkNormalizeHandler: HandlerDefinition = {
	id: 'example.heading-permalink-normalize',
	version: '0.1.0',
	stage: 'normalize',
	applies(node): boolean {
		if (!HEADING_TAGS.has(node.tagName)) return false;
		// Cheap, read-only: only inspect direct children (permalink anchors
		// and their wrappers live directly inside the heading).
		for (const child of node.childNodes) {
			const childElement = asElement(child);
			if (
				childElement !== undefined &&
				(isPermalinkAnchor(childElement) ||
					containsPermalinkAnchor(childElement))
			) {
				return true;
			}
		}
		return false;
	},
	run(node, context): HandlerResult {
		const removed = removePermalinkAnchorsWithin(node, context.adapter);
		if (removed === 0) {
			return cleanResult(false, 'skipped');
		}
		const provenance: ProvenanceInput = {
			source: 'dom',
			stage: 'normalize',
			status: 'exact',
			handlerId: headingPermalinkNormalizeHandler.id,
			selector: 'h1 a, h2 a, h3 a, h4 a, h5 a, h6 a'
		};
		return {
			changed: true,
			status: 'applied',
			diagnostics: [],
			provenance: [provenance]
		};
	}
};

/**
 * One-level-deep containment probe used by `applies` so the cheap check can
 * still see anchors wrapped in a `span`/`div` inside the heading.
 */
function containsPermalinkAnchor(wrapper: DomElement): boolean {
	const wrapperClass = (wrapper.attributes['class'] ?? '').toLowerCase();
	if (
		!wrapperClass.includes('anchor') &&
		!wrapperClass.includes('permalink') &&
		wrapper.tagName !== 'span' &&
		wrapper.tagName !== 'div'
	) {
		return false;
	}
	for (const child of wrapper.childNodes) {
		const childElement = asElement(child);
		if (childElement !== undefined && isPermalinkAnchor(childElement)) {
			return true;
		}
	}
	return false;
}

/** Depth-first removal of permalink anchors inside `root`, via the adapter. */
function removePermalinkAnchorsWithin(root: DomElement, adapter: DomAdapter): number {
	let removed = 0;
	for (const child of root.childNodes) {
		const childElement = asElement(child);
		if (childElement === undefined) continue;
		if (isPermalinkAnchor(childElement)) {
			adapter.removeChild(root, child);
			removed += 1;
			continue;
		}
		removed += removePermalinkAnchorsWithin(childElement, adapter);
	}
	return removed;
}

// ---------------------------------------------------------------------------
// Exports (off the production path; consumed by contract tests only)
// ---------------------------------------------------------------------------

/** Both RFC-4201 Story C example handlers; no registry, no pipeline wiring. */
export const EXAMPLE_HANDLERS: readonly HandlerDefinition[] = Object.freeze([
	githubAlertRecoverHandler,
	headingPermalinkNormalizeHandler
]);
