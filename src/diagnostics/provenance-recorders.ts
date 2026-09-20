/**
 * RFC-3302 Story C — source & handler evidence producers.
 *
 * Thin, DOM-free helpers that turn the three evidence-producing integration
 * points of the pipeline into canonical provenance entries inside an injected
 * {@link ProvenanceStore}:
 *
 * - DOM source: an element/subtree adopted straight from the (adapted)
 *   document tree — source `dom`, status `exact`;
 * - extractor/API fallback: content or metadata that came from a site/API
 *   extractor instead of the DOM (or that the DOM path fell back to) —
 *   source `extractor`/`api`, typically status `reconstructed`;
 * - handler invocation: content reconstructed by an explicit handler (e.g.
 *   the canonicalizer's `onUnknownNode` callback) — source `rule`, status
 *   `reconstructed`.
 *
 * All helpers are total: they never throw, they only pass closed-schema
 * plain data to the store (which sanitizes, bounds, and deduplicates), and
 * they return the stable entry id — or `undefined` when the store rejected
 * the input (invalid shape or exhausted budget), in which case callers
 * simply omit the reference. They never attach refs themselves: attaching
 * is the canonicalizer's/profile's job (`withNodeProvenanceRefs`,
 * `createDocumentProfile`), so these functions stay pure recorders.
 *
 * Also lives here: the minimal explainability summary
 * ({@link summarizeProvenance}) — a bounded count-only projection with no
 * evidence text, selectors, or locations — which stays available even when
 * full provenance is turned off (RFC-3302 acceptance).
 *
 * Module constraints:
 * - Pure and DOM-free: no DOM types, no host globals, no clock, no logger,
 *   never throws on user-shaped input. Imports only the Story A store.
 */

import type {
	ProvenanceEvidence,
	ProvenanceSource,
	ProvenanceStore
} from './provenance';
import type { DiagnosticStage } from './catalog';

// Re-exported for adapter convenience: consumers of the Story C recorders
// should not need a second import hop to build their store.
export { createProvenanceStore } from './provenance';
export type {
	ProvenanceEntry,
	ProvenanceStore
} from './provenance';

/**
 * Provenance verbosity level (RFC-3302 open question, resolved for Story C):
 * - `full` — entries are recorded and referenced from Profile nodes/claims;
 * - `summary` — no entries are recorded; only the count-only minimal
 *   explainability summary is produced.
 */
export type ProvenanceMode = 'full' | 'summary';

/** Bounded summary of one evidence payload; never full original content. */
export interface EvidenceSummaryInput {
	/** Kind bucket for the summary; defaults to `text`. */
	readonly kind?: ProvenanceEvidence['kind'];
	/** Bounded summary text; the store sanitizes and truncates it again. */
	readonly summary: string;
}

/** Input for {@link recordDomSourceEvidence}: a DOM-adopted piece of content. */
export interface DomSourceEvidenceInput {
	/** CSS selector or structural path summary; diagnostic hint only. */
	readonly selector?: string;
	/** Bounded evidence summaries supporting the adoption. */
	readonly evidence?: readonly EvidenceSummaryInput[];
	/** Pipeline stage of the adoption; defaults to `normalize`. */
	readonly stage?: DiagnosticStage;
}

/** Input for {@link recordExtractorFallbackEvidence}. */
export interface ExtractorFallbackEvidenceInput {
	/** Which non-DOM path produced the value. */
	readonly sourceKind: 'extractor' | 'api';
	/** Stable extractor id (class/rule name); recorded as `ruleId`. */
	readonly extractorId: string;
	/** Whether this was a fallback adoption (DOM miss) or the primary path. */
	readonly fallback: boolean;
	/** CSS selector the extractor supplied, when one was involved. */
	readonly selector?: string;
	/** Bounded evidence summaries (e.g. api-field / metadata evidence). */
	readonly evidence?: readonly EvidenceSummaryInput[];
	/** Pipeline stage; defaults to `find`. */
	readonly stage?: DiagnosticStage;
}

/** Input for {@link recordHandlerInvocation}. */
export interface HandlerInvocationEvidenceInput {
	/** Stable handler id; recorded as `handlerId`. */
	readonly handlerId: string;
	/** Lowercased tag name the handler reconstructed, when known. */
	readonly tagName?: string;
	/** Bounded summary of what the handler produced. */
	readonly outputSummary?: string;
	/** Pipeline stage; defaults to `normalize`. */
	readonly stage?: DiagnosticStage;
}

/** Extract the stable id from one record attempt; `undefined` when rejected. */
function recordId(
	result: ReturnType<ProvenanceStore['record']>
): string | undefined {
	return result.ok ? result.id : undefined;
}

function toEvidence(
	items: readonly EvidenceSummaryInput[] | undefined
): ProvenanceEvidence[] | undefined {
	if (items === undefined || items.length === 0) return undefined;
	return items.map((item) => ({
		kind: item.kind ?? 'text',
		summary: item.summary,
		// The canonical constructor recomputes the real truncated flag;
		// this placeholder only satisfies the closed input schema.
		truncated: false
	}));
}

/**
 * Record one DOM-source adoption. Returns the stable entry id, or
 * `undefined` when the store rejected the input (never throws).
 */
export function recordDomSourceEvidence(
	store: ProvenanceStore,
	input: DomSourceEvidenceInput
): string | undefined {
	return recordId(
		store.record({
			source: 'dom',
			stage: input.stage ?? 'normalize',
			status: 'exact',
			...(input.selector !== undefined ? { selector: input.selector } : {}),
			evidence: toEvidence(input.evidence)
		})
	);
}

/**
 * Record one extractor/API adoption or fallback. Extractor-adoptions are
 * `reconstructed` by default — the content did not come from the shared DOM
 * pipeline — and a `fallback: true` input additionally marks that the DOM
 * path missed and the extractor recovered it.
 */
export function recordExtractorFallbackEvidence(
	store: ProvenanceStore,
	input: ExtractorFallbackEvidenceInput
): string | undefined {
	const evidence = toEvidence(input.evidence);
	const fallbackEvidence = input.fallback
		? [{ kind: 'metadata' as const, summary: 'fallback=true', truncated: false }]
		: [];
	return recordId(
		store.record({
			source: input.sourceKind,
			stage: input.stage ?? 'find',
			status: 'reconstructed',
			ruleId: input.extractorId,
			...(input.selector !== undefined ? { selector: input.selector } : {}),
			evidence: [...fallbackEvidence, ...(evidence ?? []).slice(0, input.fallback ? 3 : 4)]
		})
	);
}

/**
 * Record one handler invocation that reconstructed content outside the
 * closed structural set (source `rule`, status `reconstructed`).
 */
export function recordHandlerInvocation(
	store: ProvenanceStore,
	input: HandlerInvocationEvidenceInput
): string | undefined {
	return recordId(
		store.record({
			source: 'rule',
			stage: input.stage ?? 'normalize',
			status: 'reconstructed',
			handlerId: input.handlerId,
			...(input.tagName !== undefined
				? { selector: input.tagName }
				: {}),
			evidence: toEvidence(
				input.outputSummary === undefined
					? undefined
					: [{ kind: 'handler-output', summary: input.outputSummary }]
			)
		})
	);
}

/**
 * Minimal, count-only explainability summary over provenance entries.
 * Deliberately carries no evidence text, selectors, or locations, so it is
 * safe to emit even when full provenance is disabled (RFC-3302 Story C
 * acceptance: a closed profile keeps a minimal explanation).
 */
export interface ProvenanceSummary {
	/** Number of distinct entries summarized. */
	readonly entries: number;
	/** Entries per source; every closed source key is always present. */
	readonly bySource: Readonly<Record<ProvenanceSource, number>>;
	/** Entries with `reconstructed` status. */
	readonly reconstructed: number;
}

const EMPTY_BY_SOURCE: Readonly<Record<ProvenanceSource, number>> =
	Object.freeze({
		dom: 0,
		api: 0,
		extractor: 0,
		rule: 0,
		fallback: 0
	});

/** Project entries into the minimal count-only summary (frozen, deterministic). */
export function summarizeProvenance(
	entries: readonly {
		readonly source: ProvenanceSource;
		readonly status: string;
	}[]
): ProvenanceSummary {
	const bySource: Record<ProvenanceSource, number> = { ...EMPTY_BY_SOURCE };
	let reconstructed = 0;
	for (const entry of entries) {
		bySource[entry.source] += 1;
		if (entry.status === 'reconstructed') reconstructed += 1;
	}
	return Object.freeze({
		entries: entries.length,
		bySource: Object.freeze(bySource),
		reconstructed
	});
}

/** An empty (all-zero) frozen summary, for runs that recorded nothing. */
export const EMPTY_PROVENANCE_SUMMARY: Readonly<ProvenanceSummary> =
	summarizeProvenance([]);
