/**
 * Media family `media.recover` handler (RFC-6201 Store C, canonical
 * recover-stage contract).
 *
 * One `recover`-stage handler for the media family (lazy `data-*` images,
 * `picture`/`source` variants, srcset, `<noscript>` fallback markup). It
 * delegates all candidate detection and the centralized URL policy to the
 * media evidence reader (`evidence-reader.ts`), then deterministically
 * selects one primary resource per candidate and restores it onto a single
 * canonical media element.
 *
 * Scope guards (mirroring the math/code family handlers):
 * - Deterministic selection: among reader candidates the first
 *   http/https-resolvable candidate of the highest-trust source wins;
 *   within one source the largest width (then density, then document
 *   order) wins. No browser layout state, no guessing. Inline
 *   `data:image/*` placeholders are never promoted over a real resource —
 *   with no real resource the element is kept as a `fallback`.
 * - Filter policy stays out: tracking-pixel and small-image decisions
 *   belong to the filter stage and are *never* made here; every kept
 *   element is protected (`verbatim`) so the filter decides later.
 * - All DOM reads/writes go through the injected RFC-4201
 *   `context.adapter`; the only non-subtree input is the candidate's
 *   sibling `<noscript>` (the noscript lazy fallback shape), read like the
 *   math handler reads sibling TeX scripts.
 * - Dangerous URLs fail closed: the reader rejects them into evidence
 *   `rejected` (never candidates), and the adapter independently refuses
 *   dangerous values; an adapter refusal keeps the original node and
 *   reports a closed-set diagnostic.
 * - Idempotent: processed elements carry `data-defuddle-media` and are
 *   skipped by `applies` on re-runs; a consumed sibling `<noscript>` is
 *   removed exactly once.
 * - Resource registry bridge: `HandlerResult` has no resource channel
 *   yet (RFC-4201 open question), so the handler records the
 *   selected resource on the marker attributes (`…-src` / `…-source`)
 *   for the normalize-stage media dedup/canonicalization consumers, and
 *   exports the pure mapping {@link mediaResourceInputs} that turns reader
 *   evidence into `ResourceInput` values of the RFC-3102 Profile resource
 *   registry contract (http/https only, exactly what `createResourceRegistry`
 *   accepts).
 * - Diagnostics stay inside the closed catalog: reader/adapter failures →
 *   `PIPELINE_RECOVER_FAILED` (recover stage) with a scoped `causeKind`;
 *   clean recoveries and kept fallbacks are audited through provenance
 *   and protection markers only.
 * - Not exported from the public entries (`src/node.ts` / `src/browser.ts`);
 *   the recover-stage media pass (`src/stages/recover/media.ts`) is its
 *   only engine-internal consumer.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DiagnosticRecord } from '../../diagnostics/catalog';
import type { ProvenanceInput } from '../../diagnostics/provenance';
import type { ResourceInput } from '../../profile/resources';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	HandlerDefinition,
	HandlerResult,
} from '../contracts';
import { looksLikeMediaElement, readMediaEvidence } from './evidence-reader';
import type {
	MediaCandidate,
	MediaCandidateSource,
	MediaEvidence,
	MediaUrlResolverPort,
} from './evidence-contracts';
import { mediaCandidateProvenanceInput } from './evidence-contracts';
import { MEDIA_SOURCE_PRIORITY } from './evidence-contracts';

// ---------------------------------------------------------------------------
// Engine-internal recovery marker attributes (normalize-stage dedup input)
// ---------------------------------------------------------------------------

/**
 * State attribute marking an element already processed by this handler.
 * Closed values: `recovered` (a deterministic primary resource was
 * restored onto the element), `fallback` (nothing acceptable was
 * recoverable; the original node is kept in place and protected verbatim).
 * Presence of the attribute makes `applies` return `false`, which is what
 * makes repeated runs idempotent.
 */
export const MEDIA_STATE_ATTR = 'data-defuddle-media';

/** Resolved absolute URL of the selected primary resource. */
export const MEDIA_SRC_ATTR = 'data-defuddle-media-src';

/** Verified provenance source of the selected resource (closed set). */
export const MEDIA_SOURCE_ATTR = 'data-defuddle-media-source';

/** Maximum ancestor depth for the "inside processed media" guard. */
const MAX_ANCESTOR_DEPTH = 16;

/** Verified lazy attributes consumed by a recovery (removed afterwards). */
const CONSUMED_LAZY_ATTRIBUTES: readonly string[] = [
	'data-src',
	'data-lazy-src',
	'data-original',
	'data-orig',
	'srcset',
	'data-srcset',
	'srcSet',
	'dataSrcset',
];

/**
 * Lazy attributes whose mere presence marks a candidate as needing recovery
 * (the lazy-loading attribute shapes this recover contract owns).
 */
const LAZY_ATTRIBUTE_NAMES: readonly string[] = [
	'data-src',
	'data-lazy-src',
	'data-original',
	'data-orig',
	'data-srcset',
];

/** Candidate tags this handler owns directly. */
const OWNED_TAGS: ReadonlySet<string> = new Set(['img', 'picture', 'video', 'audio', 'iframe']);

/** Attributes copied verbatim from a `<noscript>` fallback img onto the carrier. */
const NOSCRIPT_CARRIER_ATTRIBUTES: readonly string[] = ['alt', 'title', 'width', 'height'];

/** Class-name fragments marking a lazy-loading image context (closed set). */
const LAZY_CONTEXT_CLASS_FRAGMENTS: readonly string[] = [
	'lazy', 'image', 'img', 'picture', 'photo', 'media',
];

// ---------------------------------------------------------------------------
// Small structural helpers
// ---------------------------------------------------------------------------

function isElement(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

function attr(element: DomElement, name: string): string | undefined {
	const value = element.attributes[name];
	return value === undefined || value === '' ? undefined : value;
}

/** Whether an ancestor (bounded) already carries the recovery marker. */
function hasMarkedAncestor(node: DomElement): boolean {
	let current: DomElement | null = node.parent;
	let depth = 0;
	while (current !== null && depth < MAX_ANCESTOR_DEPTH) {
		if (current.attributes[MEDIA_STATE_ATTR] !== undefined) return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

/** Sibling `<noscript>` elements of the candidate (noscript fallback input). */
function siblingNoscripts(node: DomElement): readonly DomElement[] {
	const parent = node.parent;
	if (parent === null) return [];
	const found: DomElement[] = [];
	for (const child of parent.childNodes) {
		if (!isElement(child) || child === node) continue;
		if (child.tagName === 'noscript') found.push(child);
	}
	return found;
}

/** First descendant `<img>` (canonical carrier inside `<picture>`, noscript carrier source). */
function findImgDescendant(root: DomElement): DomElement | undefined {
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		for (const child of current.childNodes) {
			if (!isElement(child)) continue;
			if (child.tagName === 'img') return child;
			stack.push(child);
		}
	}
	return undefined;
}

/** Nearest ancestor element (bounded), by predicate. */
function closestWhere(
	node: DomElement,
	predicate: (element: DomElement) => boolean,
): DomElement | undefined {
	let current: DomElement | null = node;
	let depth = 0;
	while (current !== null && depth < MAX_ANCESTOR_DEPTH) {
		if (predicate(current)) return current;
		current = current.parent;
		depth += 1;
	}
	return undefined;
}

/** Whether any descendant `<img>` (outside nested noscripts) has a real URL. */
function hasRealImageDescendant(container: DomElement): boolean {
	const stack: DomElement[] = [container];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		for (const child of current.childNodes) {
			if (!isElement(child)) continue;
			if (child !== container && child.tagName === 'noscript') continue;
			if (child.tagName === 'img') {
				const src = attr(child, 'src');
				if (src !== undefined && !/^data:/i.test(src)) return true;
			}
			stack.push(child);
		}
	}
	return false;
}

/** Lazy promotion context guard: figure ancestor or lazy/media class hints. */
function isLazyPromotionContext(node: DomElement): boolean {
	if (closestWhere(node, current => current.tagName === 'figure') !== undefined) return true;
	const parent = node.parent;
	if (parent === null) return false;
	const hints = (value: string | undefined): boolean => {
		if (value === undefined) return false;
		const lower = value.toLowerCase();
		return LAZY_CONTEXT_CLASS_FRAGMENTS.some(fragment => lower.includes(fragment));
	};
	if (hints(parent.attributes['class'])) return true;
	for (const child of parent.childNodes) {
		if (isElement(child) && child !== node && hints(child.attributes['class'])) return true;
	}
	return false;
}

// ---------------------------------------------------------------------------
// Diagnostics and provenance (closed catalog)
// ---------------------------------------------------------------------------

function recoverFailedDiagnostic(causeKind: string): DiagnosticRecord {
	return { code: 'PIPELINE_RECOVER_FAILED', details: { causeKind } };
}

function failedProvenance(handlerId: string, summary: string): ProvenanceInput {
	return {
		source: 'dom',
		stage: 'recover',
		status: 'failed',
		handlerId,
		evidence: [{ kind: 'handler-output', summary, truncated: false }],
	};
}

// ---------------------------------------------------------------------------
// Deterministic selection policy
// ---------------------------------------------------------------------------

/** Whether the raw value is an inline `data:image/*` placeholder. */
function isInlinePlaceholder(candidate: MediaCandidate): boolean {
	return candidate.urlStatus === 'absolute' && /^data:image\//i.test(candidate.rawUrl.trim());
}

/** Whether the candidate resolved to a real http(s) resource. */
function isRealResource(candidate: MediaCandidate): boolean {
	return candidate.resolvedUrl !== undefined && /^https?:\/\//i.test(candidate.resolvedUrl);
}

/**
 * Deterministic primary selection (media.recover contract): the highest-trust source
 * that yields a real http(s) resource wins; within that source the largest
 * width descriptor, then the largest density, then document order wins.
 * A placeholder is returned only when no real resource exists anywhere in
 * the evidence; `undefined` means nothing acceptable.
 */
export function selectPrimaryMediaCandidate(
	candidates: readonly MediaCandidate[],
): MediaCandidate | undefined {
	let best: MediaCandidate | undefined;
	let bestSourcePriority = -1;
	let bestWidth = -1;
	let bestDensity = -1;
	let bestOrder = Number.POSITIVE_INFINITY;
	for (const candidate of candidates) {
		if (!isRealResource(candidate)) continue;
		const sourcePriority = MEDIA_SOURCE_PRIORITY[candidate.source];
		const width = candidate.descriptor?.width ?? -1;
		const density = candidate.descriptor?.density ?? -1;
		const order = candidate.provenance.order;
		if (
			sourcePriority > bestSourcePriority ||
			(sourcePriority === bestSourcePriority && width > bestWidth) ||
			(sourcePriority === bestSourcePriority && width === bestWidth && density > bestDensity) ||
			(sourcePriority === bestSourcePriority && width === bestWidth && density === bestDensity && order < bestOrder)
		) {
			best = candidate;
			bestSourcePriority = sourcePriority;
			bestWidth = width;
			bestDensity = density;
			bestOrder = order;
		}
	}
	if (best !== undefined) return best;
	return candidates.find(isInlinePlaceholder);
}

// ---------------------------------------------------------------------------
// Resource registry bridge (minimal, explicit)
// ---------------------------------------------------------------------------

/**
 * Map reader evidence to RFC-3102 `ResourceInput` values. Only http(s)
 * candidates are emitted — exactly what `createResourceRegistry`
 * accepts — deduplicated by resolved URL in first-seen (priority) order.
 * Placeholders (`data:image/*`) and rejected/dangerous URLs never enter
 * the registry. The normalize-stage media dedup module consumes this
 * together with the `data-defuddle-media-src` marker attributes; the ABI
 * itself carries no resource channel yet (RFC-4201 open question).
 */
export function mediaResourceInputs(
	evidence: MediaEvidence,
	alt?: string,
	title?: string,
): readonly ResourceInput[] {
	const seen = new Set<string>();
	const inputs: ResourceInput[] = [];
	for (const candidate of evidence.candidates) {
		if (!isRealResource(candidate)) continue;
		const url = candidate.resolvedUrl;
		if (url === undefined || seen.has(url)) continue;
		seen.add(url);
		inputs.push({
			url,
			...(alt !== undefined && alt !== '' ? { alt } : {}),
			...(title !== undefined && title !== '' ? { title } : {}),
			source: candidate.source,
		});
	}
	return inputs;
}

// ---------------------------------------------------------------------------
// URL resolution port (handler-owned, host-free interface)
// ---------------------------------------------------------------------------

/**
 * Resolver built on the runtime URL implementation. The reader's port
 * keeps handlers free of `URL` in their signatures; this construction site
 * is the single place the standard URL parser enters the media family.
 * (The DOM-free Profile resource registry uses the same constructor.)
 */
const urlResolver: MediaUrlResolverPort = {
	resolve(rawUrl: string, baseUrl: string): string | undefined {
		try {
			return new URL(rawUrl, baseUrl).href;
		} catch {
			return undefined;
		}
	},
};

// ---------------------------------------------------------------------------
// Recovery helpers
// ---------------------------------------------------------------------------

/** Remove a consumed attribute; a no-op when absent. */
function removeAttr(adapter: DomAdapter, element: DomElement, name: string): void {
	if (element.attributes[name] !== undefined) adapter.removeAttribute(element, name);
}

/** Read evidence from the candidate plus its sibling `<noscript>` fallback. */
function readFullEvidence(
	node: DomElement,
	baseUrl: string | undefined,
): { evidence: MediaEvidence; noscriptSiblings: readonly DomElement[] } | undefined {
	const options = baseUrl !== undefined ? { baseUrl, resolveUrl: urlResolver } : {};
	const own = readMediaEvidence(node, options);
	if (!own.ok) return undefined;
	const noscripts = siblingNoscripts(node);
	if (noscripts.length === 0 || node.tagName === 'noscript') {
		return { evidence: own.value, noscriptSiblings: [] };
	}
	// Merge sibling noscript candidates into the evidence (bounded: one
	// read per sibling, same reader budget).
	const candidates = [...own.value.candidates];
	const rejected = [...own.value.rejected];
	for (const noscript of noscripts) {
		const nested = readMediaEvidence(noscript, options);
		if (!nested.ok) continue;
		candidates.push(...nested.value.candidates);
		rejected.push(...nested.value.rejected);
	}
	// Re-rank deterministically: priority first, document order breaks ties
	// (own candidates first, then noscript candidates in sibling order).
	const merged: MediaEvidence = {
		isMedia: own.value.isMedia,
		candidates: [...candidates].sort(
			(a, b) =>
				priorityOf(b.source) - priorityOf(a.source) ||
				a.provenance.order - b.provenance.order,
		),
		primaryIndex: -1,
		rejected: [...rejected],
		duplicateResolvedUrls: own.value.duplicateResolvedUrls,
	};
	return { evidence: merged, noscriptSiblings: noscripts };
}

function priorityOf(source: MediaCandidateSource): number {
	switch (source) {
		case 'src': return 100;
		case 'data-src': return 95;
		case 'data-lazy-src': return 90;
		case 'data-original': return 85;
		case 'data-orig': return 80;
		case 'srcset': return 75;
		case 'data-srcset': return 70;
		case 'picture-source-src': return 65;
		case 'picture-source-srcset': return 60;
		case 'picture-source-data-srcset': return 55;
		case 'noscript-src': return 50;
		case 'noscript-srcset': return 45;
	}
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

/**
 * The unified media recover handler. Pipeline order note: it must run
 * before hidden-element removal and before class-based removals — that is
 * when lazy attributes, `<picture>` sources and `<noscript>` fallbacks are
 * still observable. Kept fallbacks are protected so the filter stage
 * (tracking pixels, small images) decides later.
 */
export const mediaRecoverHandler: HandlerDefinition = {
	id: 'media.recover',
	version: '0.1.0',
	stage: 'recover',
	applies(node): boolean {
		// Cheap and read-only: own attribute snapshot plus a bounded
		// ancestor probe. The marker check makes repeated runs idempotent.
		if (node.attributes[MEDIA_STATE_ATTR] !== undefined) return false;
		if (hasMarkedAncestor(node)) return false;
		if (OWNED_TAGS.has(node.tagName)) return true;
		// A standalone `<noscript>` fallback (no media sibling to recover onto)
		// owns its own promotion path — standalone noscript promotion is part
		// of this media.recover contract.
		if (node.tagName === 'noscript') return true;
		// Lazy placeholders living on non-media wrappers still own an img.
		return attr(node, 'data-src') !== undefined || attr(node, 'data-srcset') !== undefined;
	},
	run(node, context): HandlerResult {
		const handlerId = mediaRecoverHandler.id;
		try {
			// Idempotency guard for run-after-run on the same element.
			if (node.attributes[MEDIA_STATE_ATTR] !== undefined) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const read = readFullEvidence(node, context.sourceUrl ?? undefined);
			if (read === undefined) {
				// Reader failure (oversized subtree / non-element): fail
				// closed with the closed-set recover diagnostic; node kept
				// and protected verbatim. No marker: the element is not
				// media-recoverable at all, later runs re-check cheaply.
				return {
					changed: false,
					status: 'failed',
					diagnostics: [recoverFailedDiagnostic('media-evidence-too-large')],
					provenance: [failedProvenance(handlerId, 'media-evidence-too-large')],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			const { evidence, noscriptSiblings } = read;
			if (!evidence.isMedia) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const primary = selectPrimaryMediaCandidate(evidence.candidates);
			if (primary === undefined || isInlinePlaceholder(primary)) {
				// Nothing real was recoverable (lazy attributes empty,
				// relative-unresolved without a base, or every URL rejected
				// as dangerous). Fail closed: keep the original node,
				// mark fallback so re-runs never re-enter, protect verbatim,
				// audit through provenance. Filter policy (tracking pixel,
				// small image) decides later — never this handler.
				const reason =
					primary === undefined
						? evidence.rejected.length > 0
							? 'no-acceptable-candidate (dangerous or invalid URLs only)'
							: 'no-acceptable-candidate'
						: 'placeholder-only';
				adapterMarkFallback(context.adapter, node);
				return {
					changed: true,
					status: 'applied',
					diagnostics: [],
					provenance: [failedProvenance(handlerId, reason)],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			const resolvedUrl = primary.resolvedUrl;
			if (resolvedUrl === undefined) {
				// Unreachable by selection, kept as a fail-closed guard.
				return {
					changed: false,
					status: 'failed',
					diagnostics: [recoverFailedDiagnostic('media-unresolved-selection')],
					provenance: [failedProvenance(handlerId, 'media-unresolved-selection')],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			if (node.tagName === 'noscript') {
				// Standalone fallback: promote the real resource onto a new img
				// carrier before the noscript, then consume the noscript. Skips
				// (fail-closed, `fallback` marker) outside lazy contexts and when
				// a real image already exists in the container (resource dedupe guard).
				const parent = node.parent;
				if (parent === null) {
					adapterMarkFallback(context.adapter, node);
					return {
						changed: true,
						status: 'applied',
						diagnostics: [],
						provenance: [failedProvenance(handlerId, 'noscript-without-parent')],
						protectedElements: [{ element: node, reason: 'verbatim' }],
					};
				}
				if (!isLazyPromotionContext(node)) {
					adapterMarkFallback(context.adapter, node);
					return {
						changed: true,
						status: 'applied',
						diagnostics: [],
						provenance: [failedProvenance(handlerId, 'noscript-outside-lazy-context')],
						protectedElements: [{ element: node, reason: 'verbatim' }],
					};
				}
				const container =
					closestWhere(node, current => current.tagName === 'figure') ?? parent;
				if (hasRealImageDescendant(container)) {
					// A hydrated copy already carries the resource; the fallback
					// only duplicates it. Consume the noscript, promote nothing.
					context.adapter.removeChild(parent, node);
					return {
						changed: true,
						status: 'applied',
						diagnostics: [],
						provenance: [mediaCandidateProvenanceInput(primary, handlerId)],
					};
				}
				const carrier = context.adapter.createElement('img');
				const sourceImg = findImgDescendant(node);
				for (const name of NOSCRIPT_CARRIER_ATTRIBUTES) {
					const value = sourceImg === undefined ? undefined : attr(sourceImg, name);
					if (value !== undefined) context.adapter.setAttribute(carrier, name, value);
				}
				// Root-relative fallback semantics: the resolved absolute URL is
				// written onto the carrier.
				context.adapter.setAttribute(carrier, 'src', resolvedUrl);
				context.adapter.setAttribute(carrier, MEDIA_STATE_ATTR, 'recovered');
				context.adapter.setAttribute(carrier, MEDIA_SRC_ATTR, resolvedUrl);
				context.adapter.setAttribute(carrier, MEDIA_SOURCE_ATTR, primary.source);
				context.adapter.insertBefore(parent, carrier, node);
				context.adapter.removeChild(parent, node);
				return {
					changed: true,
					status: 'applied',
					diagnostics: [],
					provenance: [mediaCandidateProvenanceInput(primary, handlerId)],
					protectedElements: [{ element: carrier, reason: 'verbatim' }],
				};
			}

			// All writes go through the adapter; it independently refuses
			// dangerous URL values (double screening with the reader).
			const adapter = context.adapter;
			const target = recoveryTarget(adapter, node);
			if (target === undefined) {
				return {
					changed: false,
					status: 'failed',
					diagnostics: [recoverFailedDiagnostic('media-no-target-element')],
					provenance: [failedProvenance(handlerId, 'media-no-target-element')],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			const currentSrc = attr(target, 'src');
			// Scope guard (media.recover behavior contract): the recover stage
		// only owns the placeholder/missing-`src` and lazy-attribute shapes —
		// healthy elements (a real http(s) `src`, a plain relative `src`, a
		// `<picture>` with a live img) are left untouched: variant selection
		// (`<picture>`/srcset winning over `src`) stays with the downstream
		// normalize/export steps, and relative URLs of healthy elements are
		// resolved by `resolveRelativeUrls` against the document `<base
		// href>` — not prematurely canonicalized here against the source
		// URL.
			const needsRecovery =
				LAZY_ATTRIBUTE_NAMES.some(
					name =>
						node.attributes[name] !== undefined || target.attributes[name] !== undefined,
				) ||
				(currentSrc === undefined &&
					!(node.tagName === 'video' &&
						node.childNodes.some(child =>
							isElement(child) && child.tagName === 'source' && attr(child, 'src') !== undefined,
						))) ||
				/^data:/i.test(currentSrc ?? '');
			if (!needsRecovery) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}
			// Every recovery writes the URL resolved against the source URL
			// (placeholder/lazy candidates only — healthy elements never get
			// here, so relative `src`s of healthy elements keep flowing through
			// the base-href-aware `resolveRelativeUrls` step).
			const writeSrc = resolvedUrl;
			let changed = false;
			if (currentSrc !== writeSrc) {
				adapter.setAttribute(target, 'src', writeSrc);
				changed = true;
			}
			// Consume the lazy/srcset attributes the selection superseded so
			// later steps (dedup, exporter) never see two competing URLs.
			for (const name of CONSUMED_LAZY_ATTRIBUTES) {
				if (target.attributes[name] !== undefined) {
					adapter.removeAttribute(target, name);
					changed = true;
				}
			}
			// A `<picture>`'s `<source>` variants were consumed by the
			// selection; exactly one canonical img survives.
			if (node.tagName === 'picture') {
				for (const child of [...node.childNodes]) {
					if (isElement(child) && child.tagName === 'source') {
						adapter.removeChild(node, child);
						changed = true;
					}
				}
			}
			// The sibling `<noscript>` fallback duplicates the recovered
			// resource; remove it exactly once (idempotent re-runs see the
			// marker and never reach this point again).
			for (const noscript of noscriptSiblings) {
				const parent = noscript.parent;
				if (parent !== null) {
					adapter.removeChild(parent, noscript);
					changed = true;
				}
			}

			adapter.setAttribute(node, MEDIA_STATE_ATTR, 'recovered');
			adapter.setAttribute(node, MEDIA_SRC_ATTR, writeSrc);
			adapter.setAttribute(node, MEDIA_SOURCE_ATTR, primary.source);
			changed = true;

			const provenance: ProvenanceInput = mediaCandidateProvenanceInput(primary, handlerId);
			return {
				changed,
				status: 'applied',
				diagnostics: [],
				provenance: [provenance],
				protectedElements: [{ element: target, reason: 'verbatim' }],
			};
		} catch {
			// Total handler: recoverable conditions never throw. Adapter
			// refusals (dangerous URL) land here — the original node is
			// untouched (each write is the last structural step before the
			// next) and the failure is auditable.
			return {
				changed: false,
				status: 'failed',
				diagnostics: [recoverFailedDiagnostic('media-handler-threw')],
				provenance: [failedProvenance(handlerId, 'media-handler-threw')],
			};
		}
	},
};

/** Adapter-facing fallback marking (kept separate for clarity). */
function adapterMarkFallback(adapter: DomAdapter, node: DomElement): void {
	adapter.setAttribute(node, MEDIA_STATE_ATTR, 'fallback');
}

/**
 * The element that carries the recovered `src`: the candidate itself for
 * img/video/audio/iframe; the `<img>` inside a `<picture>` (created when
 * the picture only had `<source>` variants).
 */
function recoveryTarget(adapter: DomAdapter, node: DomElement): DomElement | undefined {
	if (node.tagName === 'picture') {
		const img = findImgDescendant(node);
		if (img !== undefined) return img;
		const created = adapter.createElement('img');
		adapter.appendChild(node, created);
		return created;
	}
	if (OWNED_TAGS.has(node.tagName)) return node;
	// Lazy wrapper (data-src on a non-media element): the inner img carries
	// the resource; a wrapper without one is not recoverable here.
	return findImgDescendant(node);
}
