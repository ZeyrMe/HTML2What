/**
 * RFC-4405 Story C — callout evidence reader.
 *
 * Read-only classification of one `DomElement` (RFC-4201 ABI port) into a
 * {@link CalloutEvidence} candidate: GitHub markdown alerts, Bootstrap
 * alerts, Obsidian publish callouts, Hugo/Docsy admonitions and callout
 * asides. Mirrors the classification the legacy `standardizeCallouts`
 * performed, plus the Story C additions:
 *
 * - kind mapping through the closed {@link CALLOUT_KIND_SET}; unknown page
 *   types are reported with `kindDegraded` (the handler degrades them to
 *   `note` with a structured diagnostic — never silently);
 * - explicit-title priority `element` → `data-callout-title` → default;
 * - Obsidian fold state (`is-collapsible`/`is-collapsed`) as evidence.
 *
 * The reader never mutates the tree, never imports a concrete DOM
 * implementation or host global, and fails closed (`too-large`) when the
 * candidate subtree exceeds the node budget.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import type {
	CalloutEvidence,
	CalloutEvidenceResult,
	CalloutEvidenceScan,
	CalloutTitleSource,
	RejectedCalloutCandidate,
} from './evidence-contracts';
import { CALLOUT_KIND_SET } from './evidence-contracts';

/** Node budget for one candidate subtree (mirrors the footnote reader). */
export const MAX_CALLOUT_EVIDENCE_NODES = 20_000;

/** Bound on any page-derived type string kept in evidence. */
const MAX_TYPE_LENGTH = 64;

/** Bound on any page-derived title string kept in evidence. */
const MAX_TITLE_LENGTH = 256;

/** Hugo/Docsy admonition type classes (closed set, legacy parity). */
const ADMONITION_TYPE_CLASSES: ReadonlySet<string> = new Set([
	'info', 'warning', 'note', 'tip', 'danger', 'caution', 'important',
	'abstract', 'success', 'question', 'failure', 'bug', 'example', 'quote',
]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isElement(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

function classTokens(element: DomElement): readonly string[] {
	const raw = element.attributes['class'];
	if (raw === undefined || raw === '') return [];
	return raw.trim().split(/\s+/);
}

function firstClassMatching(
	element: DomElement,
	predicate: (token: string) => boolean,
): string | undefined {
	return classTokens(element).find(predicate);
}

function hasClassToken(element: DomElement, token: string): boolean {
	return classTokens(element).includes(token);
}

function bounded(value: string, limit: number): string {
	return value.trim().slice(0, limit);
}

function capitalize(value: string): string {
	return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Explicit-title priority (Story C decision), shared by every source
 * shape: title element → `data-callout-title` attribute → default.
 * A present, non-blank title element always wins over the attribute.
 */
function resolveExplicitTitle(
	titleElement: DomElement | undefined,
	dataTitle: string,
): { title: string; titleSource: CalloutTitleSource } {
	if (titleElement !== undefined && titleElement.textContent.trim() !== '') {
		return {
			title: bounded(titleElement.textContent, MAX_TITLE_LENGTH),
			titleSource: 'element',
		};
	}
	if (dataTitle !== '') {
		return { title: dataTitle, titleSource: 'data-attr' };
	}
	return { title: '', titleSource: 'default' };
}

/** Normalize a page-derived type string to the closed kind vocabulary. */
export function normalizeCalloutKind(
	rawType: string,
): { kind: string; degraded: boolean } {
	const normalized = rawType.trim().toLowerCase();
	if (normalized !== '' && CALLOUT_KIND_SET.has(normalized)) {
		return { kind: normalized, degraded: false };
	}
	return { kind: 'note', degraded: true };
}

interface WalkResult {
	readonly element: DomElement | undefined;
	readonly visited: number;
}

/**
 * First descendant element matching `predicate` (pre-order, bounded).
 * Mirrors `querySelector` semantics for the simple cases used here.
 */
function findDescendant(
	root: DomElement,
	predicate: (element: DomElement) => boolean,
): WalkResult {
	const stack: DomElement[] = [root];
	let visited = 0;
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		for (const child of current.childNodes) {
			visited += 1;
			if (visited > MAX_CALLOUT_EVIDENCE_NODES) return { element: undefined, visited };
			if (!isElement(child)) continue;
			if (predicate(child)) return { element: child, visited };
			stack.push(child);
		}
	}
	return { element: undefined, visited };
}

/** All descendant elements matching `predicate` (document order, bounded). */
function findDescendants(
	root: DomElement,
	predicate: (element: DomElement) => boolean,
): { elements: readonly DomElement[]; visited: number } {
	const found: DomElement[] = [];
	const stack: DomElement[] = [root];
	let visited = 0;
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		// Push children reversed so matches surface in document order.
		const elementChildren: DomElement[] = [];
		for (const child of current.childNodes) {
			visited += 1;
			if (visited > MAX_CALLOUT_EVIDENCE_NODES) return { elements: found, visited };
			if (isElement(child)) elementChildren.push(child);
		}
		for (let index = elementChildren.length - 1; index >= 0; index -= 1) {
			const child = elementChildren[index];
			if (child === undefined) continue;
			if (predicate(child)) found.push(child);
			stack.push(child);
		}
	}
	return { elements: found, visited };
}

// ---------------------------------------------------------------------------
// Per-source classification
// ---------------------------------------------------------------------------

interface SourceShape {
	readonly rawType: string;
	readonly title: string;
	readonly titleSource: CalloutTitleSource;
	readonly titleElement: DomElement | undefined;
	readonly contentElement: DomElement | undefined;
	readonly fold: 'collapsed' | 'open' | undefined;
}

function githubAlertShape(element: DomElement): SourceShape {
	const typeClass = firstClassMatching(
		element,
		token => token.startsWith('markdown-alert-') && token !== 'markdown-alert',
	);
	const rawType = typeClass !== undefined ? typeClass.replace('markdown-alert-', '') : 'note';
	const titleElement = findDescendant(
		element,
		child => hasClassToken(child, 'markdown-alert-title'),
	).element;
	const dataTitle = bounded(element.attributes['data-callout-title'] ?? '', MAX_TITLE_LENGTH);
	const { title, titleSource } = resolveExplicitTitle(titleElement, dataTitle);
	return {
		rawType,
		title,
		titleSource,
		titleElement,
		contentElement: undefined,
		fold: undefined,
	};
}

function bootstrapAlertShape(element: DomElement): SourceShape {
	const typeClass = firstClassMatching(
		element,
		token => token.startsWith('alert-') && token !== 'alert-dismissible',
	);
	const rawType = typeClass !== undefined ? typeClass.replace('alert-', '') : 'note';
	const titleElement = findDescendant(
		element,
		child => hasClassToken(child, 'alert-heading') || hasClassToken(child, 'alert-title'),
	).element;
	const dataTitle = bounded(element.attributes['data-callout-title'] ?? '', MAX_TITLE_LENGTH);
	const { title, titleSource } = resolveExplicitTitle(titleElement, dataTitle);
	return {
		rawType,
		title,
		titleSource,
		titleElement,
		contentElement: undefined,
		fold: undefined,
	};
}

function admonitionShape(element: DomElement): SourceShape {
	const typeClass = firstClassMatching(element, token => ADMONITION_TYPE_CLASSES.has(token));
	const rawType = typeClass !== undefined ? typeClass : 'note';
	const titleElement = findDescendant(
		element,
		child => hasClassToken(child, 'admonition-title'),
	).element;
	const dataTitle = bounded(element.attributes['data-callout-title'] ?? '', MAX_TITLE_LENGTH);
	const { title, titleSource } = resolveExplicitTitle(titleElement, dataTitle);
	const contentElement =
		findDescendant(element, child => hasClassToken(child, 'admonition-content')).element ??
		findDescendant(element, child => hasClassToken(child, 'details-content')).element;
	return {
		rawType,
		title,
		titleSource,
		titleElement,
		contentElement,
		fold: undefined,
	};
}

function obsidianShape(element: DomElement): SourceShape {
	const rawType = bounded(element.attributes['data-callout'] ?? '', MAX_TYPE_LENGTH);
	// Explicit-title priority: the Obsidian title element wins over the
	// `data-callout-title` attribute (Story C decision); evidence only —
	// the handler never rewrites an Obsidian title in place.
	const titleElement = findDescendant(
		element,
		child => hasClassToken(child, 'callout-title'),
	).element;
	const dataTitle = bounded(element.attributes['data-callout-title'] ?? '', MAX_TITLE_LENGTH);
	const { title, titleSource } = resolveExplicitTitle(titleElement, dataTitle);
	const collapsed = hasClassToken(element, 'is-collapsed');
	return {
		rawType,
		title,
		titleSource,
		titleElement: undefined,
		contentElement: undefined,
		fold: collapsed ? 'collapsed' : 'open',
	};
}

function asideShape(element: DomElement): SourceShape {
	const typeClass = firstClassMatching(element, token => token.startsWith('callout-'));
	const rawType = typeClass !== undefined ? typeClass.replace('callout-', '') : 'note';
	const contentElement = findDescendant(
		element,
		child => hasClassToken(child, 'callout-content'),
	).element;
	const dataTitle = bounded(element.attributes['data-callout-title'] ?? '', MAX_TITLE_LENGTH);
	const { title, titleSource } = resolveExplicitTitle(undefined, dataTitle);
	return {
		rawType,
		title,
		titleSource,
		titleElement: undefined,
		contentElement,
		fold: undefined,
	};
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/**
 * Read-only classification of one element as a callout candidate.
 * Cheap structural evidence first (classes/attributes on the element
 * itself), then a bounded subtree walk for title/content elements.
 * Fails closed on oversized subtrees; never throws.
 */
export function readCalloutEvidence(node: DomNode): CalloutEvidenceResult {
	if (!isElement(node)) {
		return {
			ok: false,
			error: { code: 'not-an-element', message: 'callout evidence requires an element node' },
		};
	}

	const rejected: RejectedCalloutCandidate[] = [];
	const reject = (reason: RejectedCalloutCandidate['reason']): CalloutEvidenceResult => {
		rejected.push({ element: node, reason });
		return { ok: true, value: { candidate: undefined, rejected } };
	};

	const classes = classTokens(node);
	const isAdmonition = classes.includes('admonition');
	const isBootstrapAlert =
		classes.includes('alert') &&
		firstClassMatching(node, token => token.startsWith('alert-')) !== undefined;
	const isGithubAlert = classes.includes('markdown-alert');
	const isObsidianCallout =
		classes.includes('callout') &&
		(classes.includes('is-collapsible') || classes.includes('is-collapsed'));
	const isAside =
		node.tagName === 'aside' &&
		firstClassMatching(node, token => token.startsWith('callout')) !== undefined;

	// Legacy parity: an admonition that already carries `data-callout`
	// (a previous conversion of this or the legacy pass) is skipped.
	if (
		node.attributes['data-callout'] !== undefined &&
		!isGithubAlert &&
		!isObsidianCallout &&
		!isAside
	) {
		return reject('already-standardized');
	}

	if (!isAdmonition && !isBootstrapAlert && !isGithubAlert && !isObsidianCallout && !isAside) {
		return reject('no-callout-evidence');
	}

	const shape: SourceShape = isGithubAlert
		? githubAlertShape(node)
		: isObsidianCallout
			? obsidianShape(node)
			: isAside
				? asideShape(node)
				: isAdmonition
					? admonitionShape(node)
					: bootstrapAlertShape(node);

	// Budget check: the shape walks above are bounded individually; an
	// oversized subtree still produced a deterministic classification, but
	// fail closed so the handler cannot loop over an adversarial tree.
	const census = findDescendants(node, () => false);
	if (census.visited >= MAX_CALLOUT_EVIDENCE_NODES) {
		return {
			ok: false,
			error: {
				code: 'too-large',
				message: 'callout candidate subtree exceeded the node budget',
			},
		};
	}

	const source = isGithubAlert
		? 'github-alert'
		: isObsidianCallout
			? 'obsidian'
			: isAside
				? 'aside'
				: isAdmonition
					? 'admonition'
					: 'bootstrap-alert';

	const { kind, degraded } = normalizeCalloutKind(shape.rawType);
	const title =
		shape.titleSource === 'default' ? capitalize(kind) : shape.title;

	const candidate: CalloutEvidence = {
		element: node,
		source,
		rawType: bounded(shape.rawType, MAX_TYPE_LENGTH),
		kind,
		kindDegraded: degraded,
		title,
		titleSource: shape.titleSource,
		titleElement: shape.titleElement,
		contentElement: shape.contentElement,
		fold: shape.fold,
	};

	return { ok: true, value: { candidate, rejected } };
}
