/**
 * DOM-free document profile model.
 *
 * A `DocumentProfile` is the frozen, deterministic result of the extraction
 * pipeline: metadata claims about the document, the normalized content tree,
 * optional source URL, footnotes and bounded provenance references. This module must stay free of any DOM dependency — it operates
 * on plain data only.
 */

import type { ProfileNode } from "./nodes";
// RFC-3302 Story B: the top-level provenance registry is a stable read-only
// projection of the DOM-free provenance store's snapshot. Type-only import:
// this module stays free of runtime imports (see the DOM-free test).
import type { ProvenanceEntry } from "../diagnostics/provenance";
import type { FootnoteDefinition } from "./references";

/**
 * Profile schema version: an independent data contract version, explicitly
 * not the NPM package version. This is the single canonical definition
 * (RFC-3103 Story C): the RFC-3103 validator imports and re-exports this
 * exact constant, so the written contract and the validated contract can
 * never drift apart. Kept local so this module stays DOM-free and free of
 * runtime imports (see the DOM-free test).
 */
export interface ProfileSchemaVersion {
	readonly major: number;
	readonly minor: number;
}

/** The profile schema version written by this factory and serializer. */
export const PROFILE_SCHEMA_VERSION: Readonly<ProfileSchemaVersion> =
	Object.freeze({ major: 2, minor: 0 });

/** Closed set of metadata keys extracted from a document. */
export type MetadataClaimKey =
	| "title"
	| "description"
	| "author"
	| "published"
	| "language"
	| "site"
	| "image";

/**
 * A single piece of metadata with its origin and a confidence score.
 *
 * RFC-3302 Story B: a claim may alternatively cite one or more stable
 * provenance entry ids via `provenanceRefs` — this is how multi-source
 * claims (e.g. a title merged from DOM and API evidence) explain themselves.
 * Refs are ids only, never entry history; `confidence` and `provenanceRefs`
 * are mutually exclusive (enforced by the RFC-3103 validator).
 */
export type MetadataClaim = {
	key: MetadataClaimKey;
	value: string | null;
	source: string;
} &
	(
		| {
				confidence: number;
				provenanceRefs?: never;
		  }
		| {
				confidence?: never;
				provenanceRefs: readonly string[];
		  }
	);

/** Metadata layer of a document profile: an immutable claim list. */
export interface DocumentMetadata {
	claims: readonly MetadataClaim[];
}

/**
 * Finite document content model. Empty legacy resource/diagnostic placeholders
 * may be omitted; runtime diagnostics belong to read/export results. Optional
 * provenance exists only to resolve explicit node/claim provenance references.
 */
export interface DocumentProfile {
	/** Data-contract schema version (RFC-3103 Story C); independent of the NPM version. */
	readonly schemaVersion: Readonly<ProfileSchemaVersion>;
	metadata: DocumentMetadata;
	/** Known HTTP(S) input location, independent of metadata claims. */
	readonly sourceUrl?: string;
	content: import("./nodes").ProfileNode;
	resources?: readonly [];
	diagnostics?: readonly [];
	provenance?: readonly ProvenanceEntry[];
	/**
	 * Optional footnote definitions. The validator checks this collection
	 * whenever it is present — closed property set, canonical `fn<n>` ids,
	 * injection-free labels and fully validated content nodes, plus duplicate
	 * ids and dangling references in the global invariants — and the
	 * RFC-5102 markdown renderer resolves `footnoteRef` labels against it.
	 * Type-only reference: stays within the DOM-free profile modules.
	 */
	footnotes?: readonly import("./references").FootnoteDefinition[];
}

/** Read-only view returned by the profile factory. */
export type FrozenDocumentProfile = Readonly<DocumentProfile> & {
	readonly resources: readonly [];
	readonly diagnostics: readonly [];
	readonly provenance: readonly ProvenanceEntry[];
};

/** Code-unit string ordering (locale-independent, deterministic). */
function compareStrings(a: string | null, b: string | null): number {
	if (a === null && b === null) return 0;
	if (a === null) return -1;
	if (b === null) return 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic claim ordering: key, then source, then value. */
function compareClaims(a: MetadataClaim, b: MetadataClaim): number {
	const byKey = compareStrings(a.key, b.key);
	if (byKey !== 0) return byKey;
	const bySource = compareStrings(a.source, b.source);
	if (bySource !== 0) return bySource;
	return compareStrings(a.value, b.value);
}

/** Copy one claim with a frozen `provenanceRefs` array (RFC-3302 Story B). */
function copyClaim(claim: MetadataClaim): MetadataClaim {
	const copy: MetadataClaim = { ...claim };
	if (claim.provenanceRefs !== undefined) {
		copy.provenanceRefs = Object.freeze([...claim.provenanceRefs]);
	}
	return copy;
}

/**
 * Canonical, order-stable projection of one provenance entry for
 * serialization. Field order is fixed (`id`, `kind`, `source`, `stage`,
 * `status`, `ruleId`, `handlerId`, `selector`, `location`, `evidence`);
 * optional fields are emitted only when defined. Mirrors
 * `serializeProvenanceEntry` without a runtime import (this module stays
 * import-free at runtime).
 */
function provenanceProjection(entry: ProvenanceEntry): Record<string, unknown> {
	return {
		id: entry.id,
		kind: entry.kind,
		source: entry.source,
		stage: entry.stage,
		status: entry.status,
		...(entry.ruleId !== undefined ? { ruleId: entry.ruleId } : {}),
		...(entry.handlerId !== undefined
			? { handlerId: entry.handlerId }
			: {}),
		...(entry.selector !== undefined ? { selector: entry.selector } : {}),
		...(entry.location !== undefined ? { location: entry.location } : {}),
		...(entry.evidence !== undefined ? { evidence: entry.evidence } : {}),
	};
}

/** Copy and freeze a registry entry so callers cannot mutate nested evidence. */
function copyProvenanceEntry(entry: ProvenanceEntry): ProvenanceEntry {
	const location =
		entry.location === undefined
			? undefined
			: Object.freeze({ ...entry.location });
	const evidence =
		entry.evidence === undefined
			? undefined
			: Object.freeze(
					entry.evidence.map((item) => Object.freeze({ ...item })),
				);
	return Object.freeze({
		...entry,
		...(location === undefined ? {} : { location }),
		...(evidence === undefined ? {} : { evidence }),
	});
}

/**
 * Copy and freeze the plain data tree at the profile boundary.
 *
 * Profile nodes and footnote definitions are trees of plain objects and
 * arrays.  The constructors freeze their own outputs, but a caller can still
 * provide a structurally valid object assembled by hand.  Copying first is
 * important: freezing caller-owned objects would unexpectedly mutate them.
 */
function copyAndFreeze<T>(value: T, seen = new WeakMap<object, unknown>()): T {
	if (value === null || typeof value !== 'object') return value;

	const source = value as object;
	if (seen.has(source)) return seen.get(source) as T;

	if (Array.isArray(value)) {
		const copy: unknown[] = [];
		seen.set(source, copy);
		for (const item of value) copy.push(copyAndFreeze(item, seen));
		return Object.freeze(copy) as T;
	}

	const copy: Record<string, unknown> = {};
	seen.set(source, copy);
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		copy[key] = copyAndFreeze(item, seen);
	}
	return Object.freeze(copy) as T;
}

/**
 * Build a deeply frozen `DocumentProfile`.
 *
 * Claims are copied (with frozen `provenanceRefs` arrays), sorted by (key,
 * source, value), and frozen — both the claim objects and the claim list.
 * `provenance` (optional, RFC-3302 Story B) is copied into a frozen array of
 * the store's already-frozen entries; omitting it yields an empty registry,
 * so profiles without provenance stay legal. `footnotes` (optional,
 * RFC-5102 Story C) is copied into a frozen collection when supplied. The
 * profile object itself and its empty `resources` / `diagnostics`
 * collections are frozen too, so the returned profile is fully immutable.
 */
export function createDocumentProfile(
	metadata: DocumentMetadata,
	content: ProfileNode,
	provenance?: readonly ProvenanceEntry[],
	footnotes?: readonly FootnoteDefinition[],
): FrozenDocumentProfile {
	const claims: readonly MetadataClaim[] = Object.freeze(
		metadata.claims
			.map(copyClaim)
			.sort(compareClaims)
			.map((claim) => Object.freeze(claim)),
	);

	const frozenMetadata: DocumentMetadata = Object.freeze({ claims });
	const frozenProvenance: readonly ProvenanceEntry[] = Object.freeze(
		provenance === undefined ? [] : provenance.map(copyProvenanceEntry),
	);
	const frozenFootnotes: readonly FootnoteDefinition[] | undefined =
		footnotes === undefined
			? undefined
			: copyAndFreeze(footnotes);
	const frozenProfile: FrozenDocumentProfile = Object.freeze({
		schemaVersion: PROFILE_SCHEMA_VERSION,
		metadata: frozenMetadata,
		content: copyAndFreeze(content),
		resources: Object.freeze([]) as readonly [],
		diagnostics: Object.freeze([]) as readonly [],
		provenance: frozenProvenance,
		...(frozenFootnotes === undefined ? {} : { footnotes: frozenFootnotes }),
	});
	return frozenProfile;
}

/**
 * Serialize a profile to a stable JSON string.
 *
 * Stability is guaranteed by re-sorting claims into the canonical order
 * before stringification, so two profiles with equal content always produce
 * byte-identical JSON regardless of input claim order.
 */
export function serializeDocumentProfile(
	profile: Readonly<DocumentProfile>,
): string {
	const canonical = {
		schemaVersion: {
			major: profile.schemaVersion.major,
			minor: profile.schemaVersion.minor,
		},
		metadata: {
			claims: profile.metadata.claims
				.slice()
				.sort(compareClaims)
				.map((claim) => ({
					key: claim.key,
					value: claim.value,
					source: claim.source,
					...(claim.confidence !== undefined
						? { confidence: claim.confidence }
						: {}),
					...(claim.provenanceRefs !== undefined
						? { provenanceRefs: [...claim.provenanceRefs] }
						: {}),
				})),
		},
		...(profile.sourceUrl === undefined ? {} : { sourceUrl: profile.sourceUrl }),
		content: profile.content,
		...(profile.footnotes === undefined ? {} : { footnotes: profile.footnotes }),
		...(profile.resources === undefined ? {} : { resources: [] }),
		...(profile.diagnostics === undefined ? {} : { diagnostics: [] }),
		...(profile.provenance === undefined ? {} : { provenance: profile.provenance.map(provenanceProjection) }),
	};
	return JSON.stringify(canonical);
}
