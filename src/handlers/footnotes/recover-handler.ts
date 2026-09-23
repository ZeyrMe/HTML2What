/**
 * RFC-4405 Story B — unified footnote recover handler.
 *
 * One `recover`-stage handler for the footnote definition family. It reuses
 * the Story A reference reader (`evidence-reader.ts`) and the Story B
 * definition reader (`definition-reader.ts`) and establishes the
 * bidirectional reference ↔ definition relation as engine-internal marker
 * attributes:
 *
 * - Reference markers get `data-defuddle-footnote="ref"` plus a stable
 *   shared id in `data-defuddle-footnote-id` — the ref/definition ids are
 *   deterministic (document-order based), never copied from unstable
 *   page ids, and never rewritten into `href`/body text.
 * - Definitions get `data-defuddle-footnote="definition"` with the same
 *   shared id and are protected (`verbatim`) so hidden-element and
 *   low-scoring removal cannot delete recovered content; duplicate
 *   definitions are marked `"duplicate-definition"` and never silently
 *   override the first definition in document order.
 * - Definition container roots (`ol.footnotes`, `#footnotes`,
 *   `role="doc-endnotes"`, sidenote bodies) are marked
 *   `"definition-root"` — the related-root signal Story C consumes when
 *   moving definitions out of body flow.
 * - Definition-side backlinks (`role="doc-backlink"`, `a.footnum`,
 *   `#fnref:…`) are detached: their display glyphs (↩, ^, "1.") must
 *   never enter body semantics; the exporter renders return symbols, the
 *   DOM does not carry them.
 *
 * Diagnostics (closed catalog): a reference with no matching definition
 * emits `NORMALIZE_FOOTNOTE_DANGLING`; duplicate definition ids emit
 * `NORMALIZE_FOOTNOTE_DUPLICATE`. Clean recoveries are audited through
 * provenance + protection markers only.
 *
 * Scope guards:
 * - `applies` is read-only and cheap: it inspects only the element's own
 *   attribute snapshot (role/id/class footnote vocabulary or the run
 *   marker) — no traversal.
 * - `run` reads and writes only through the injected `context.adapter`
 *   (RFC-4201 ABI); no concrete linkedom/JSDOM/browser types, no host
 *   globals, no exporter, no Profile surface. Backend-agnostic.
 * - Idempotent: the processed root carries
 *   `data-defuddle-footnote-scan="done"`, which makes both `applies` and
 *   re-`run` skip, so repeated execution never duplicates markers or
 *   diagnostics. No hidden state outside the DOM.
 * - Deterministic: ids derive from document order and normalized linkage
 *   keys only.
 * - Fail-closed: reader failures and thrown errors return
 *   `status: 'failed'` + `PIPELINE_RECOVER_FAILED` and keep the subtree
 *   protected; user-shaped input never throws.
 * - Engine-internal; not wired into the Defuddle orchestrator and not
 *   exported from `src/node.ts` (the public entry) (family switch is Story C).
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DiagnosticRecord } from '../../diagnostics/catalog';
import type { ProvenanceInput } from '../../diagnostics/provenance';
import type {
	DomAdapter,
	DomElement,
	HandlerDefinition,
	HandlerProtectionMarker,
	HandlerResult,
} from '../contracts';
import { readFootnoteReferences } from './evidence-reader';
import type { FootnoteReferenceEvidence } from './evidence-contracts';
import { normalizeFootnoteKey, readFootnoteDefinitions } from './definition-reader';
import type { FootnoteDefinitionEvidence } from './definition-contracts';

// ---------------------------------------------------------------------------
// Engine-internal marker attributes (Story C related-root input)
// ---------------------------------------------------------------------------

/**
 * State attribute written by this handler. Closed values:
 * - `'ref'` on reference markers,
 * - `'definition'` on the kept definition of a link,
 * - `'duplicate-definition'` on later definitions sharing an id,
 * - `'definition-root'` on definition container roots (related roots),
 * - `'dangling'` on references with no matching definition.
 * Presence on the processed root's scan marker (`done`) makes runs
 * idempotent.
 */
export const FOOTNOTE_STATE_ATTR = 'data-defuddle-footnote';

/** Stable shared ref/definition id (`fn-<n>`, document-order based). */
export const FOOTNOTE_ID_ATTR = 'data-defuddle-footnote-id';

/** Kind of the marked element (ref/definition shape provenance). */
export const FOOTNOTE_KIND_ATTR = 'data-defuddle-footnote-kind';

/** Scan-complete marker on the processed root; makes runs idempotent. */
export const FOOTNOTE_SCAN_ATTR = 'data-defuddle-footnote-scan';

/** Max page-derived diagnostic key length (bounded before cataloging). */
const MAX_DIAGNOSTIC_ID_LENGTH = 64;

// ---------------------------------------------------------------------------
// Closed local vocabularies
// ---------------------------------------------------------------------------

/** Cheap role/id/class signals that make `applies` accept an element. */
const APPLIES_ROLES: ReadonlySet<string> = new Set([
	'doc-footnote',
	'doc-endnote',
	'doc-endnotes',
	'doc-footnotes',
	'doc-bibliography',
	'doc-noteref',
	'doc-biblioref',
]);
const APPLIES_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'footnotes',
	'footnote',
	'footnotes-list',
	'footnote-reference',
	'footnote-ref',
	'footnoteref',
	'footnote-item',
	'footnotes-item',
	'footnote-definition',
	'footnote-definitions',
	'endnote',
	'endnotes',
	'sidenote',
	'references',
]);
const APPLIES_ID_RE = /^(fn:?|fnd|fnr|fnref|_?ftn|cite_note|cite_ref|endnotes?|footnotes?|sn:?)/i;
const APPLIES_HREF_RE = /#(?:_?ftn|fn|footnotes?|cite_note|endnotes?|notes?|ref-?link)(?:[-_:.]?\d|[-_:.])/i;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function classTokens(element: DomElement): readonly string[] {
	const raw = element.attributes['class'];
	if (raw === undefined || raw === '') return [];
	return raw.trim().split(/\s+/);
}

function hasClassToken(element: DomElement, tokens: ReadonlySet<string>): boolean {
	return classTokens(element).some(token => tokens.has(token));
}

/** Bounded, sanitized diagnostic id (page-derived keys are untrusted). */
function diagnosticId(key: string): string {
	const bounded = key.slice(0, MAX_DIAGNOSTIC_ID_LENGTH);
	return bounded === '' ? '(unkeyed)' : bounded;
}

// ---------------------------------------------------------------------------
// Linkage
// ---------------------------------------------------------------------------

/**
 * One resolved ref ↔ definition link plus the diagnostics the linkage
 * produced. Pure over the two scan results; mutation happens later.
 */
interface FootnoteLinkage {
	/** Stable ids assigned to refs, aligned with `referenceOrders`. */
	readonly stableIds: readonly string[];
	/** Index (into the definition scan) each ref links to, or `undefined`. */
	readonly definitionIndexes: readonly (number | undefined)[];
	/** Definition scan indexes that duplicate an earlier definition key. */
	readonly duplicateDefinitionIndexes: readonly number[];
}

	// Deterministic linkage: normalized key first, then label digits, then
	// document-order pairing of unkeyed markers with unkeyed definitions
	// (loose `hr`-separated and sidenote patterns).
function linkReferencesToDefinitions(
	references: readonly FootnoteReferenceEvidence[],
	definitions: readonly FootnoteDefinitionEvidence[],
): FootnoteLinkage {
	// First definition in document order wins per key; later ones are
	// duplicates and never silently override it.
	const definitionByKey = new Map<string, number>();
	const definitionByLabel = new Map<string, number>();
	const duplicateDefinitionIndexes: number[] = [];
	definitions.forEach((definition, index) => {
		if (definition.definitionKey !== '') {
			const existing = definitionByKey.get(definition.definitionKey);
			if (existing === undefined) {
				definitionByKey.set(definition.definitionKey, index);
			} else {
				duplicateDefinitionIndexes.push(index);
			}
		}
		if (definition.label !== '' && !definitionByLabel.has(definition.label)) {
			definitionByLabel.set(definition.label, index);
		}
	});

	const stableIds: string[] = [];
	const definitionIndexes: (number | undefined)[] = [];
	const consumedDefinitions = new Set<number>();
	for (const reference of references) {
		let linked: number | undefined;
		const key = normalizeFootnoteKey(reference.candidateId);
		if (key !== '') {
			linked = definitionByKey.get(key);
		}
		// Label-digit fallback: `sup a#fnref-1` → definition "1."
		if (linked === undefined && reference.marker !== undefined) {
			const byLabel = definitionByLabel.get(reference.marker);
			if (byLabel !== undefined && !consumedDefinitions.has(byLabel)) {
				linked = byLabel;
			}
		}
		// Document-order fallback: an unkeyed marker with no digits claims
		// the next unconsumed definition whose key and label are both empty
		// (Tufte sidenote bodies, loose unkeyed notes).
		if (
			linked === undefined &&
			key === '' &&
			(reference.marker === undefined || reference.candidateId === '')
		) {
			for (let dIndex = 0; dIndex < definitions.length; dIndex += 1) {
				const candidate = definitions[dIndex];
				if (
					candidate !== undefined &&
					candidate.definitionKey === '' &&
					candidate.label === '' &&
					!consumedDefinitions.has(dIndex)
				) {
					linked = dIndex;
					break;
				}
			}
		}
		// One definition per reference in document order: a definition may
		// back multiple references (rfc-4405 multi-ref), but fallback matches
		// are consumed so distinct refs never share by accident.
		if (linked !== undefined && key === '') {
			consumedDefinitions.add(linked);
		}
		definitionIndexes.push(linked);
		stableIds.push(`fn-${reference.order}`);
	}
	return { stableIds, definitionIndexes, duplicateDefinitionIndexes };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

/**
 * The unified footnote recover handler. Pipeline order note: it must run
 * before hidden-element and low-scoring removal; the returned protection
 * markers (`verbatim`) keep hidden/external definitions alive until Story
 * C moves them into the related-root channel.
 */
export const footnoteRecoverHandler: HandlerDefinition = {
	id: 'footnote.recover',
	version: '0.1.0',
	stage: 'recover',
	applies(node): boolean {
		// Cheap and read-only: only the element's own attribute snapshot.
		if (node.attributes[FOOTNOTE_SCAN_ATTR] !== undefined) return false;
		if (node.attributes[FOOTNOTE_STATE_ATTR] !== undefined) return false;
		const role = node.attributes['role'];
		if (role !== undefined && APPLIES_ROLES.has(role)) return true;
		if (hasClassToken(node, APPLIES_CLASS_TOKENS)) return true;
		const id = node.attributes['id'];
		if (id !== undefined && APPLIES_ID_RE.test(id)) return true;
		const href = node.attributes['href'];
		return node.tagName === 'a' && href !== undefined && APPLIES_HREF_RE.test(href);
	},
	run(node, context): HandlerResult {
		const failed = (causeKind: string): HandlerResult => ({
			changed: false,
			status: 'failed',
			diagnostics: [{ code: 'PIPELINE_RECOVER_FAILED', details: { causeKind } }],
			provenance: [
				{
					source: 'dom',
					stage: 'recover',
					status: 'failed',
					handlerId: footnoteRecoverHandler.id,
					evidence: [
						{ kind: 'handler-output', summary: causeKind, truncated: false },
					],
				},
			],
			protectedElements: [{ element: node, reason: 'verbatim' }],
		});

		try {
			// Idempotency guard: the processed root carries the scan marker.
			if (node.attributes[FOOTNOTE_SCAN_ATTR] !== undefined) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const adapter = context.adapter;
			const referenceScan = readFootnoteReferences(node);
			if (!referenceScan.ok) {
				return failed(`footnote-reference-${referenceScan.error.code}`);
			}
			const definitionScan = readFootnoteDefinitions(node);
			if (!definitionScan.ok) {
				return failed(`footnote-definition-${definitionScan.error.code}`);
			}

			const references = referenceScan.value.references;
			const definitions = definitionScan.value.definitions;
			const roots = definitionScan.value.roots;

			if (references.length === 0 && definitions.length === 0 && roots.length === 0) {
				// Nothing footnote-shaped: mark the root scanned so repeated
				// candidate visits stay cheap, but report no change.
				adapter.setAttribute(node, FOOTNOTE_SCAN_ATTR, 'done');
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const linkage = linkReferencesToDefinitions(references, definitions);
			const diagnostics: DiagnosticRecord[] = [];
			const protectedElements: HandlerProtectionMarker[] = [];
			let changed = false;

			/** Set an attribute only when the value differs (idempotent). */
			const mark = (element: DomElement, name: string, value: string): void => {
				if (element.attributes[name] === value) return;
				adapter.setAttribute(element, name, value);
				changed = true;
			};

			// Reference markers: stable ref ids; dangling refs keep body
			// semantics (the marker text stays) but are flagged.
			const danglingCount = { value: 0 };
			references.forEach((reference, index) => {
				const stableId = linkage.stableIds[index];
				if (stableId === undefined) return;
				const linked = linkage.definitionIndexes[index];
				if (linked === undefined) {
					danglingCount.value += 1;
					mark(reference.element, FOOTNOTE_STATE_ATTR, 'dangling');
					diagnostics.push({
						code: 'NORMALIZE_FOOTNOTE_DANGLING',
						details: { refId: diagnosticId(stableId) },
					});
				} else {
					mark(reference.element, FOOTNOTE_STATE_ATTR, 'ref');
				}
				mark(reference.element, FOOTNOTE_ID_ATTR, stableId);
				mark(reference.element, FOOTNOTE_KIND_ATTR, reference.kind);
			});

			// Definitions: kept (linked or not — a definition with no ref is
			// preserved, not deleted) get stable ids matching their refs.
			const idByDefinitionIndex = new Map<number, string>();
			linkage.definitionIndexes.forEach((definitionIndex, referenceIndex) => {
				if (definitionIndex === undefined) return;
				if (!idByDefinitionIndex.has(definitionIndex)) {
					const stableId = linkage.stableIds[referenceIndex];
					if (stableId !== undefined) idByDefinitionIndex.set(definitionIndex, stableId);
				}
			});
			const duplicateIndexes = new Set(linkage.duplicateDefinitionIndexes);
			const definitionByElement = new Map<DomElement, number>();
			definitions.forEach((definition, index) => {
				if (definitionByElement.has(definition.element)) return;
				definitionByElement.set(definition.element, index);
				const stableId = idByDefinitionIndex.get(index);
				mark(
					definition.element,
					FOOTNOTE_STATE_ATTR,
					duplicateIndexes.has(index) ? 'duplicate-definition' : 'definition',
				);
				mark(definition.element, FOOTNOTE_KIND_ATTR, definition.kind);
				if (stableId !== undefined) {
					mark(definition.element, FOOTNOTE_ID_ATTR, stableId);
				} else if (duplicateIndexes.has(index)) {
					mark(definition.element, FOOTNOTE_ID_ATTR, diagnosticId(definition.definitionKey));
				}
				protectedElements.push({ element: definition.element, reason: 'verbatim' });

				// Backlink display glyphs never enter body semantics: detach
				// the backlink anchors inside recovered definitions.
				for (const backlink of definition.backlinks) {
					const parent = backlink.element.parent;
					if (parent === null) continue;
					adapter.removeChild(parent, backlink.element);
					changed = true;
				}
			});
			for (const index of linkage.duplicateDefinitionIndexes) {
				const definition = definitions[index];
				if (definition !== undefined) {
					diagnostics.push({
						code: 'NORMALIZE_FOOTNOTE_DUPLICATE',
						details: { footnoteId: diagnosticId(definition.definitionKey) },
					});
				}
			}

			// Related roots: definition containers are protected and marked
			// so Story C can collect them out of body flow. Elements that are
			// themselves definitions (Tufte `span.sidenote` bodies) keep the
			// more precise `definition` state and are not overwritten.
			for (const root of roots) {
				if (!definitionByElement.has(root.element)) {
					mark(root.element, FOOTNOTE_STATE_ATTR, 'definition-root');
					mark(root.element, FOOTNOTE_KIND_ATTR, root.kind);
				}
				protectedElements.push({ element: root.element, reason: 'verbatim' });
			}

			// Scan marker last: only a completed run marks the root done.
			adapter.setAttribute(node, FOOTNOTE_SCAN_ATTR, 'done');

			const linkedCount = linkage.definitionIndexes.filter(
				index => index !== undefined,
			).length;
			const provenance: ProvenanceInput = {
				source: 'dom',
				stage: 'recover',
				status: 'reconstructed',
				handlerId: footnoteRecoverHandler.id,
				evidence: [
					{
						kind: 'handler-output',
						summary: `refs=${references.length} linked=${linkedCount} dangling=${danglingCount.value} definitions=${definitions.length} duplicates=${linkage.duplicateDefinitionIndexes.length} roots=${roots.length}`,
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
			return failed('footnote-handler-threw');
		}
	},
};
