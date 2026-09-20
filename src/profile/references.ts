/**
 * RFC-3102 Story C — DOM-free footnote and cross-node reference index.
 *
 * Pure registry for footnote definitions and references inside a single
 * document Profile:
 *
 * - `ProfileId` / `FootnoteId` are branded, engine-minted identifiers with a
 *   canonical wire format (`p<n>` / `fn<n>`, no leading zeros). Raw DOM ids
 *   can never flow into these types: the brand can only be attached through
 *   `createProfileId` / `createFootnoteId` after format validation, and the
 *   registry builder only accepts branded values.
 * - A `FootnoteReference` carries Profile ids only (the referenced
 *   definition's `FootnoteId` and the referencing `NodeId`); it never stores
 *   DOM ids or element references.
 * - `createReferenceIndex` detects duplicate definitions and dangling
 *   references (the checks Story C needs), orders everything
 *   deterministically (numeric id order for definitions; definition order,
 *   then first-seen occurrence for references), and returns frozen results.
 * - Errors are structured values with `code`, `path` and `id`; nothing is
 *   thrown. This is deliberately not the full RFC-3103 validator.
 * - Serialization is deterministic and acyclic: the JSON is built from plain
 *   derived objects, so no `Map` or shared reference can create a cycle.
 *
 * Module constraints: DOM-free (no imports of DOM implementations or host
 * globals), no network, no module-level mutable state, every function pure.
 */

import type { NodeId, ProfileNode } from './nodes';

declare const profileIdBrand: unique symbol;

/**
 * Engine-minted identifier for a document-scoped Profile entity.
 *
 * Canonical format: `p` followed by a positive decimal integer without
 * leading zeros (e.g. `p1`, `p42`). Ids are stable within a single Profile
 * build only; raw DOM ids must never be reused as Profile ids.
 */
export type ProfileId = string & { readonly [profileIdBrand]: true };

declare const footnoteIdBrand: unique symbol;

/**
 * Engine-minted identifier for a footnote definition (e.g. `fn1`).
 *
 * A `FootnoteId` is a specialized Profile id: references inside footnote
 * nodes must use this type, never a raw DOM id.
 */
export type FootnoteId = string & { readonly [footnoteIdBrand]: true };

/** Canonical `ProfileId` wire format: `p` + digits, no leading zeros. */
const PROFILE_ID_PATTERN = /^p[1-9][0-9]*$/;

/** Canonical `FootnoteId` wire format: `fn` + digits, no leading zeros. */
const FOOTNOTE_ID_PATTERN = /^fn[1-9][0-9]*$/;

/** One footnote definition registered in a Profile. */
export interface FootnoteDefinition {
	/** Engine-minted definition id (never a raw DOM id). */
	readonly id: FootnoteId;
	/** Optional human-readable label (e.g. the marker text `1`, `*`). */
	readonly label?: string;
	/** Normalized inline content of the definition. */
	readonly content: readonly ProfileNode[];
}

/** One reference to a footnote definition, located on a content node. */
export interface FootnoteReference {
	/** The referenced definition. Profile ids only; never a DOM id. */
	readonly definitionId: FootnoteId;
	/** The Profile node carrying the reference marker. */
	readonly nodeId: NodeId;
	/** Occurrence index of this reference for its definition (0-based). */
	readonly occurrence: number;
}

/** Immutable index over footnote definitions and their references. */
export interface ReferenceIndex {
	/** Definitions in ascending numeric id order (`fn1` < `fn2` < `fn10`). */
	readonly definitions: readonly FootnoteDefinition[];
	/** References in definition order, then first-seen occurrence order. */
	readonly references: readonly FootnoteReference[];
	/** All references grouped per definition id, in index order. */
	readonly referencesByDefinition: ReadonlyMap<FootnoteId, readonly FootnoteReference[]>;
	/** Definition ids no reference points at, in index order. */
	readonly unreferencedDefinitionIds: readonly FootnoteId[];
}

/** Builder input for one footnote definition. */
export interface FootnoteDefinitionInput {
	readonly id: FootnoteId;
	readonly label?: string;
	readonly content: readonly ProfileNode[];
}

/** Builder input for one footnote reference. */
export interface FootnoteReferenceInput {
	readonly definitionId: FootnoteId;
	readonly nodeId: NodeId;
}

/** Stable, structured issue codes for the reference registry. */
export type ReferenceIssueCode =
	| 'invalid-profile-id'
	| 'invalid-footnote-id'
	| 'duplicate-footnote-definition'
	| 'dangling-footnote-reference';

/** Structured issue: never thrown, always carries code, JSON path and id. */
export interface ReferenceIssue {
	readonly code: ReferenceIssueCode;
	/** JSON path of the offending input (e.g. `definitions[2]`). */
	readonly path: string;
	/** The offending id value as a plain string (may be invalid). */
	readonly id: string;
	readonly message: string;
}

/**
 * Discriminated result. Check `ok` before reading `index`; failures carry the
 * full (deterministically ordered) issue list instead of failing on the first
 * error, so callers can report every duplicate and dangling reference at once.
 */
export type ReferenceIndexResult =
	| { readonly ok: true; readonly index: ReferenceIndex }
	| { readonly ok: false; readonly errors: readonly ReferenceIssue[] };

/** Discriminated `createProfileId` result; check `ok` before reading `id`. */
export type ProfileIdValidation =
	| { readonly ok: true; readonly id: ProfileId }
	| { readonly ok: false; readonly error: ReferenceIssue };

/** Discriminated `createFootnoteId` result; check `ok` before reading `id`. */
export type FootnoteIdValidation =
	| { readonly ok: true; readonly id: FootnoteId }
	| { readonly ok: false; readonly error: ReferenceIssue };

/** Pure `ProfileId` format predicate over untrusted strings. */
export function isValidProfileId(value: string): boolean {
	return PROFILE_ID_PATTERN.test(value);
}

/** Pure `FootnoteId` format predicate over untrusted strings. */
export function isValidFootnoteId(value: string): boolean {
	return FOOTNOTE_ID_PATTERN.test(value);
}

/**
 * Mint a `ProfileId` from an untrusted string, purely and without throwing.
 * The value is validated exactly as given — no trimming or normalization —
 * so only the canonical spelling can pass (`p01` is rejected).
 */
export function createProfileId(value: string): ProfileIdValidation {
	if (!isValidProfileId(value)) {
		return {
			ok: false,
			error: issue(
				'invalid-profile-id',
				'$',
				value,
				`profile id must match p<positive integer> without leading zeros, got '${value}'`
			)
		};
	}
	return { ok: true, id: value as ProfileId };
}

/**
 * Mint a `FootnoteId` from an untrusted string, purely and without throwing.
 * Same canonical-format contract as `createProfileId`, with the `fn` prefix.
 */
export function createFootnoteId(value: string): FootnoteIdValidation {
	if (!isValidFootnoteId(value)) {
		return {
			ok: false,
			error: issue(
				'invalid-footnote-id',
				'$',
				value,
				`footnote id must match fn<positive integer> without leading zeros, got '${value}'`
			)
		};
	}
	return { ok: true, id: value as FootnoteId };
}

/**
 * Build a frozen reference index from definition and reference inputs.
 *
 * Checks, in deterministic order:
 * 1. Duplicate definition ids (reported at the *second* and later
 *    occurrence's path, keeping the first occurrence).
 * 2. Dangling references — a reference whose `definitionId` has no matching
 *    definition.
 *
 * Output ordering is fully deterministic: definitions are sorted by the
 * numeric part of their id; references follow that definition order, and
 * within one definition keep first-seen input order (exposed as `occurrence`).
 */
export function createReferenceIndex(
	definitions: readonly FootnoteDefinitionInput[],
	references: readonly FootnoteReferenceInput[]
): ReferenceIndexResult {
	const errors: ReferenceIssue[] = [];
	const seenDefinitionIds = new Set<string>();

	for (const [index, definition] of definitions.entries()) {
		if (seenDefinitionIds.has(definition.id)) {
			errors.push(
				issue(
					'duplicate-footnote-definition',
					`definitions[${index}]`,
					definition.id,
					`duplicate footnote definition id '${definition.id}' (first defined earlier)`
				)
			);
		} else {
			seenDefinitionIds.add(definition.id);
		}
	}

	for (const [index, reference] of references.entries()) {
		if (!seenDefinitionIds.has(reference.definitionId)) {
			errors.push(
				issue(
					'dangling-footnote-reference',
					`references[${index}]`,
					reference.definitionId,
					`footnote reference points at undefined definition '${reference.definitionId}'`
				)
			);
		}
	}

	if (errors.length > 0) {
		return Object.freeze({ ok: false, errors: Object.freeze(errors) });
	}

	// All inputs are valid; build the deterministic index.
	const sortedInputs = [...definitions].sort(compareDefinitionIds);
	const frozenDefinitions = Object.freeze(
		sortedInputs.map(definition =>
			Object.freeze({
				id: definition.id,
				label: definition.label,
				content: Object.freeze([...definition.content])
			})
		)
	);

	const grouped = new Map<FootnoteId, FootnoteReference[]>();
	for (const definition of frozenDefinitions) {
		grouped.set(definition.id, []);
	}

	const frozenReferences: FootnoteReference[] = [];
	const unreferenced: FootnoteId[] = [];
	for (const definition of frozenDefinitions) {
		const bucket = grouped.get(definition.id);
		// Invariant: every definition id has a bucket from the loop above.
		if (bucket === undefined) {
			continue;
		}
		let occurrence = 0;
		for (const reference of references) {
			if (reference.definitionId !== definition.id) {
				continue;
			}
			const frozen: FootnoteReference = Object.freeze({
				definitionId: reference.definitionId,
				nodeId: reference.nodeId,
				occurrence
			});
			bucket.push(frozen);
			frozenReferences.push(frozen);
			occurrence += 1;
		}
		Object.freeze(bucket);
		if (occurrence === 0) {
			unreferenced.push(definition.id);
		}
	}

	const referencesByDefinition: ReadonlyMap<FootnoteId, readonly FootnoteReference[]> = Object.freeze(grouped);

	return Object.freeze({
		ok: true,
		index: Object.freeze({
			definitions: frozenDefinitions,
			references: Object.freeze(frozenReferences),
			referencesByDefinition,
			unreferencedDefinitionIds: Object.freeze(unreferenced)
		})
	});
}

/**
 * Serialize an index to deterministic JSON (two-space indent).
 *
 * Built from freshly derived plain objects — the internal `Map` and shared
 * reference objects are never serialized directly, so the output is acyclic
 * and property order is fixed by construction.
 */
export function serializeReferenceIndex(referenceIndex: ReferenceIndex): string {
	const referencesByDefinition: Record<string, readonly unknown[]> = {};
	for (const definition of referenceIndex.definitions) {
		const bucket = referenceIndex.referencesByDefinition.get(definition.id);
		referencesByDefinition[definition.id] = bucket === undefined ? [] : bucket;
	}
	return JSON.stringify(
		{
			definitions: referenceIndex.definitions,
			references: referenceIndex.references,
			referencesByDefinition,
			unreferencedDefinitionIds: referenceIndex.unreferencedDefinitionIds
		},
		null,
		2
	);
}

/**
 * Numeric part of a canonical `fn<n>` id. Callers only pass validated,
 * branded ids, so the slice always yields digits.
 */
function numericIdPart(id: FootnoteId): number {
	return Number.parseInt(id.slice(2), 10);
}

/** Deterministic order: numeric id ascending (so `fn2` sorts before `fn10`). */
function compareDefinitionIds(a: FootnoteDefinitionInput, b: FootnoteDefinitionInput): number {
	return numericIdPart(a.id) - numericIdPart(b.id);
}

function issue(
	code: ReferenceIssueCode,
	path: string,
	id: string,
	message: string
): ReferenceIssue {
	return Object.freeze({ code, path, id, message });
}
