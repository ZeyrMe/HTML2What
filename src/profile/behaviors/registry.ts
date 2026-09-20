/**
 * RFC-3201 Story A — Profile behavior registry (runtime validation + data).
 *
 * Pure-data, DOM-free registry of {@link BehaviorDescriptor} entries:
 *
 * - Registration validates every descriptor against the schema in
 *   `types.ts` (stable id format, known Profile kind, non-empty evidence,
 *   non-empty sorted allowed fields, valid fallback, non-empty fixture refs)
 *   plus cross-descriptor uniqueness (unique ids, one entry per kind in
 *   Story A's minimal set). Validation is fail-closed: any issue aborts
 *   registration and callers get the full deterministic issue list.
 * - The returned registry hands out deeply frozen data in deterministic
 *   (lexicographic by id) order, so lookups and golden tests are stable.
 * - No DOM, filesystem, network, handler, rule, canonicalizer or exporter
 *   dependency: importing `../nodes` is the only runtime dependency, and it
 *   is itself DOM-free.
 *
 * Story B replaces the minimal entry set with full initial coverage plus the
 * behavior-matrix generator; Story C adds the cross-module CI gate.
 */

import type { ProfileNodeKind } from '../nodes';
import { isProfileNodeKind } from '../nodes';
import { INITIAL_ADDITIONAL_BEHAVIOR_DESCRIPTORS } from './initialDescriptors';
import type {
	BehaviorDescriptor,
	BehaviorFixtureRef,
	BehaviorFallbackStrategy,
	BehaviorHtmlProjection,
	BehaviorAstProjection,
	BehaviorId,
	BehaviorRegistryIssue,
} from './types';

/** Canonical id format: `behavior.<kind>.<kebab-case-name>`. */
const BEHAVIOR_ID_PATTERN = /^behavior\.[a-z][a-zA-Z0-9]*\.[a-z0-9]+(-[a-z0-9]+)*$/;

/** Allowed-fields / fixture-ref / element / role entry format. */
const NAME_ENTRY_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
/** Evidence codes may carry one `prefix:value` segment, e.g. `element:p`. */
const EVIDENCE_ENTRY_PATTERN = /^[a-z][a-zA-Z0-9]*(?::[a-zA-Z0-9][a-zA-Z0-9-]*)?$/;
const HTML_ELEMENT_PATTERN = /^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*$/;
const FIXTURE_REF_PATTERN = /^tests\/fixtures\/[a-z0-9][a-z0-9.-]*\.html$/;

const FALLBACK_STRATEGIES: ReadonlySet<string> = new Set<BehaviorFallbackStrategy>([
	'plain-text',
	'html-passthrough',
	'omit',
]);

/** Deterministic ordering: lexicographic by id. */
function byId(a: BehaviorDescriptor, b: BehaviorDescriptor): number {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Deep-freeze helper: freezes objects and arrays recursively, returns input. */
function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object') {
		for (const child of Object.values(value as Record<string, unknown>)) {
			deepFreeze(child);
		}
		Object.freeze(value);
	}
	return value;
}

/** Build a fresh, deeply frozen copy of a descriptor for registration. */
function freezeDescriptor(descriptor: BehaviorDescriptor): BehaviorDescriptor {
	return deepFreeze({
		id: descriptor.id,
		profileKind: descriptor.profileKind,
		inputEvidence: { evidence: [...descriptor.inputEvidence.evidence] },
		allowedFields: [...descriptor.allowedFields],
		htmlProjection: {
			elements: [...descriptor.htmlProjection.elements],
			summary: descriptor.htmlProjection.summary,
		},
		astProjection: {
			roles: [...descriptor.astProjection.roles],
			summary: descriptor.astProjection.summary,
		},
		fallback: { ...descriptor.fallback },
		fixtureRefs: [...descriptor.fixtureRefs],
	});
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

/**
 * Validate one descriptor in isolation. Issues are pushed in a fixed field
 * order so the issue list is deterministic and golden-testable.
 */
function validateDescriptor(
	descriptor: BehaviorDescriptor,
	issues: BehaviorRegistryIssue[]
): void {
	const id = descriptor.id;

	if (typeof id !== 'string' || !BEHAVIOR_ID_PATTERN.test(id)) {
		issues.push({
			code: 'invalid-behavior-id',
			message: `Behavior id '${String(id)}' does not match the stable format behavior.<kind>.<name>.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	} else {
		const kindPart = id.split('.')[1] ?? '';
		if (kindPart !== descriptor.profileKind) {
			issues.push({
				code: 'id-kind-mismatch',
				message: `Behavior id '${id}' declares kind '${kindPart}' but its profileKind is '${descriptor.profileKind}'.`,
				behaviorId: id,
			});
		}
	}

	if (typeof descriptor.profileKind !== 'string' || !isProfileNodeKind(descriptor.profileKind)) {
		issues.push({
			code: 'invalid-profile-kind',
			message: `Behavior '${id}' has unknown Profile kind '${String(descriptor.profileKind)}'.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	}

	const evidence = descriptor.inputEvidence?.evidence;
	if (evidence === undefined || !Array.isArray(evidence) || evidence.length === 0) {
		issues.push({
			code: 'empty-input-evidence',
			message: `Behavior '${id}' must declare at least one input evidence entry.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	} else {
		const seen = new Set<string>();
		for (const entry of evidence) {
			if (!isNonEmptyString(entry) || !EVIDENCE_ENTRY_PATTERN.test(entry)) {
				issues.push({
					code: 'invalid-evidence-entry',
					message: `Behavior '${id}' has invalid evidence entry '${String(entry)}'.`,
					behaviorId: id,
				});
			} else if (seen.has(entry)) {
				issues.push({
					code: 'duplicate-evidence',
					message: `Behavior '${id}' declares duplicate evidence entry '${entry}'.`,
					behaviorId: id,
				});
			}
			seen.add(entry);
		}
	}

	const fields = descriptor.allowedFields;
	if (fields === undefined || !Array.isArray(fields) || fields.length === 0) {
		issues.push({
			code: 'empty-allowed-fields',
			message: `Behavior '${id}' must declare at least one allowed field.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	} else {
		const seen = new Set<string>();
		const sorted = [...fields].sort();
		if (fields.join('\u0000') !== sorted.join('\u0000')) {
			issues.push({
				code: 'unsorted-allowed-fields',
				message: `Behavior '${id}' allowedFields must be sorted.`,
				behaviorId: id,
			});
		}
		for (const field of fields) {
			if (!isNonEmptyString(field) || !NAME_ENTRY_PATTERN.test(field)) {
				issues.push({
					code: 'invalid-field-name',
					message: `Behavior '${id}' has invalid allowed field name '${String(field)}'.`,
					behaviorId: id,
				});
			} else if (seen.has(field)) {
				issues.push({
					code: 'duplicate-allowed-field',
					message: `Behavior '${id}' declares duplicate allowed field '${field}'.`,
					behaviorId: id,
				});
			}
			seen.add(field);
		}
	}

	validateHtmlProjection(id, descriptor.htmlProjection, issues);
	validateAstProjection(id, descriptor.astProjection, issues);

	const fallback = descriptor.fallback;
	if (
		fallback === undefined ||
		typeof fallback.strategy !== 'string' ||
		!FALLBACK_STRATEGIES.has(fallback.strategy)
	) {
		issues.push({
			code: 'invalid-fallback-strategy',
			message: `Behavior '${id}' has invalid fallback strategy '${String(fallback?.strategy)}'.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	}
	if (fallback === undefined || !isNonEmptyString(fallback.summary)) {
		issues.push({
			code: 'empty-fallback-summary',
			message: `Behavior '${id}' must declare a non-empty fallback summary.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	}

	const fixtureRefs = descriptor.fixtureRefs;
	if (fixtureRefs === undefined || !Array.isArray(fixtureRefs) || fixtureRefs.length === 0) {
		issues.push({
			code: 'empty-fixture-refs',
			message: `Behavior '${id}' must reference at least one fixture.`,
			behaviorId: isNonEmptyString(id) ? id : '',
		});
	} else {
		const seen = new Set<string>();
		for (const ref of fixtureRefs) {
			if (!isNonEmptyString(ref) || !FIXTURE_REF_PATTERN.test(ref)) {
				issues.push({
					code: 'invalid-fixture-ref',
					message: `Behavior '${id}' has invalid fixture reference '${String(ref)}'.`,
					behaviorId: id,
				});
			} else if (seen.has(ref)) {
				issues.push({
					code: 'duplicate-fixture-ref',
					message: `Behavior '${id}' declares duplicate fixture reference '${ref}'.`,
					behaviorId: id,
				});
			}
			seen.add(ref);
		}
	}
}

function validateHtmlProjection(
	id: BehaviorId,
	projection: BehaviorHtmlProjection,
	issues: BehaviorRegistryIssue[]
): void {
	validateProjectionEntries(id, projection?.elements, projection?.summary, 'empty-html-projection', 'invalid-html-projection-element', HTML_ELEMENT_PATTERN, 'html element', issues);
}

function validateAstProjection(
	id: BehaviorId,
	projection: BehaviorAstProjection,
	issues: BehaviorRegistryIssue[]
): void {
	validateProjectionEntries(id, projection?.roles, projection?.summary, 'empty-ast-projection', 'invalid-ast-projection-role', NAME_ENTRY_PATTERN, 'ast role', issues);
}

function validateProjectionEntries(
	id: BehaviorId,
	entries: readonly string[] | undefined,
	summary: string | undefined,
	emptyCode: 'empty-html-projection' | 'empty-ast-projection',
	entryCode: 'invalid-html-projection-element' | 'invalid-ast-projection-role',
	entryPattern: RegExp,
	entryLabel: string,
	issues: BehaviorRegistryIssue[]
): void {
	if (entries === undefined || !Array.isArray(entries) || entries.length === 0) {
		issues.push({
			code: emptyCode,
			message: `Behavior '${id}' must declare at least one ${entryLabel.toLowerCase()} in its projection.`,
			behaviorId: id,
		});
		return;
	}
	for (const entry of entries) {
		if (!isNonEmptyString(entry) || !entryPattern.test(entry)) {
			issues.push({
				code: entryCode,
				message: `Behavior '${id}' has invalid ${entryLabel.toLowerCase()} '${String(entry)}'.`,
				behaviorId: id,
			});
		}
	}
	if (!isNonEmptyString(summary)) {
		issues.push({
			code: emptyCode,
			message: `Behavior '${id}' must declare a non-empty ${entryLabel.toLowerCase()} projection summary.`,
			behaviorId: id,
		});
	}
}

/** Result of registering descriptors: either a registry or all issues. */
export type BehaviorRegistryResult =
	| { readonly ok: true; readonly registry: BehaviorRegistry }
	| { readonly ok: false; readonly issues: readonly BehaviorRegistryIssue[] };

/** Read-only, immutable view over the registered behavior descriptors. */
export interface BehaviorRegistry {
	/** All descriptors, deterministically sorted lexicographically by id. */
	listBehaviors(): readonly BehaviorDescriptor[];
	/** All ids in registry order. */
	listBehaviorIds(): readonly BehaviorId[];
	/** Descriptor by exact id, or `undefined`. */
	getBehavior(id: BehaviorId): BehaviorDescriptor | undefined;
	/** All descriptors for one Profile kind, sorted by id (usually one). */
	getBehaviorsByKind(kind: ProfileNodeKind): readonly BehaviorDescriptor[];
}

/**
 * Validate a list of descriptors and build a registry. Fail-closed: if any
 * per-descriptor issue or cross-descriptor violation (duplicate ids, duplicate
 * kinds within one registration batch) exists, `ok: false` carries the full
 * deterministic issue list and no registry is built.
 */
export function createBehaviorRegistry(
	descriptors: readonly BehaviorDescriptor[]
): BehaviorRegistryResult {
	const issues: BehaviorRegistryIssue[] = [];
	const descriptorsById = new Map<string, BehaviorDescriptor>();

	for (const descriptor of descriptors) {
		validateDescriptor(descriptor, issues);
		const id = isNonEmptyString(descriptor?.id) ? descriptor.id : '';
		if (id !== '') {
			if (descriptorsById.has(id)) {
				issues.push({
					code: 'duplicate-behavior-id',
					message: `Behavior id '${id}' is registered more than once.`,
					behaviorId: '',
				});
			} else {
				descriptorsById.set(id, descriptor);
			}
		}
	}

	const kindsSeen = new Map<ProfileNodeKind, BehaviorId>();
	for (const descriptor of descriptors) {
		const kind = descriptor?.profileKind;
		if (typeof kind !== 'string' || !isProfileNodeKind(kind)) continue;
		const firstId = kindsSeen.get(kind);
		if (firstId !== undefined && firstId !== descriptor.id) {
			issues.push({
				code: 'duplicate-profile-kind',
				message: `Profile kind '${kind}' is claimed by more than one behavior ('${firstId}' and '${String(descriptor?.id)}'); Story A registers exactly one entry per kind.`,
				behaviorId: '',
			});
		} else if (firstId === undefined && isNonEmptyString(descriptor?.id)) {
			kindsSeen.set(kind, descriptor.id);
		}
	}

	if (issues.length > 0) {
		return { ok: false, issues: Object.freeze(issues) };
	}

	const frozen = Object.freeze(descriptors.map(freezeDescriptor).sort(byId));
	const frozenIds = Object.freeze(frozen.map((descriptor) => descriptor.id));
	const emptyBehaviors = Object.freeze([]) as readonly BehaviorDescriptor[];
	const frozenById = new Map<string, BehaviorDescriptor>(frozen.map((d) => [d.id, d]));
	const byKind = new Map<ProfileNodeKind, readonly BehaviorDescriptor[]>();
	for (const kind of new Set(frozen.map((descriptor) => descriptor.profileKind))) {
		byKind.set(kind, Object.freeze(frozen.filter((descriptor) => descriptor.profileKind === kind)));
	}

	const registry: BehaviorRegistry = {
		listBehaviors: (): readonly BehaviorDescriptor[] => frozen,
		listBehaviorIds: (): readonly BehaviorId[] => frozenIds,
		getBehavior: (id: BehaviorId): BehaviorDescriptor | undefined => frozenById.get(id),
		getBehaviorsByKind: (kind: ProfileNodeKind): readonly BehaviorDescriptor[] =>
			byKind.get(kind) ?? emptyBehaviors,
	};
	Object.freeze(registry);
	return { ok: true, registry };
}

/**
 * Story A's minimal entry set: one behavior each for the `text`, `paragraph`
 * and `heading` Profile kinds. Story B replaces this with the full initial
 * coverage; the shapes below are the reviewed contracts, not scraped data.
 */
export const STORY_A_BEHAVIOR_DESCRIPTORS: readonly BehaviorDescriptor[] = [
	{
		id: 'behavior.heading.default',
		profileKind: 'heading',
		inputEvidence: { evidence: ['element:h1-h6', 'ariaRoleHeading'] },
		allowedFields: ['children', 'level'],
		htmlProjection: {
			elements: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
			summary: 'Section headings h1–h6 with inline content and a heading level.',
		},
		astProjection: {
			roles: ['blockContainer'],
			summary: 'Heading block node with a validated level 1–6 and inline children.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without heading support emit the collapsed inline text as a paragraph.',
		},
		fixtureRefs: ['tests/fixtures/headings--fragment-url-not-permalink.html'],
	},
	{
		id: 'behavior.paragraph.default',
		profileKind: 'paragraph',
		inputEvidence: { evidence: ['element:p'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['p'],
			summary: 'Paragraph elements carrying a run of inline content.',
		},
		astProjection: {
			roles: ['blockContainer'],
			summary: 'Paragraph block node whose children are the closed inline set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without paragraph structure emit the collapsed inline text.',
		},
		fixtureRefs: ['tests/fixtures/issues--263-buttons-in-paragraphs.html'],
	},
	{
		id: 'behavior.text.default',
		profileKind: 'text',
		inputEvidence: { evidence: ['textRun'] },
		allowedFields: ['value'],
		htmlProjection: {
			elements: ['text-node'],
			summary: 'Character data inside inline containers; no dedicated element of its own.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Leaf inline node carrying the raw text value before whitespace collapsing.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Text is the terminal fallback: it is always emittable as-is.',
		},
		fixtureRefs: ['tests/fixtures/issues--218-footnote-wrapper-text-lost.html'],
	},
];

/**
 * The default Story A registry instance: validated and frozen at module load.
 * Module-level state is immutable, so concurrent pipeline runs share it
 * safely. Invalid Story A data is a programming error and fails loudly.
 */
export function createDefaultBehaviorRegistry(): BehaviorRegistryResult {
	return createBehaviorRegistry(STORY_A_BEHAVIOR_DESCRIPTORS);
}

const defaultRegistryResult = createDefaultBehaviorRegistry();
if (!defaultRegistryResult.ok) {
	throw new Error(
		`Built-in behavior registry failed validation: ${JSON.stringify(defaultRegistryResult.issues)}`
	);
}

/** The shared, immutable default registry (Story A minimal entries). */
export const defaultBehaviorRegistry: BehaviorRegistry = defaultRegistryResult.registry;

/** Convenience re-export of the default registry's id list. */
export function listDefaultBehaviorIds(): readonly BehaviorId[] {
	return defaultBehaviorRegistry.listBehaviorIds();
}

export type { BehaviorFixtureRef };

/**
 * RFC-3201 Story B — the full initial kind coverage: the Story A minimal set
 * plus one reserved `behavior.<kind>.default` entry for every remaining
 * Profile kind. Exactly one behavior per kind; the one-entry-per-kind gate
 * above stays in force.
 */
export const INITIAL_BEHAVIOR_DESCRIPTORS: readonly BehaviorDescriptor[] = [
	...STORY_A_BEHAVIOR_DESCRIPTORS,
	...INITIAL_ADDITIONAL_BEHAVIOR_DESCRIPTORS,
];

/**
 * Validate and build the initial-coverage registry (24 entries, one per
 * Profile kind). Fail-closed exactly like {@link createBehaviorRegistry}.
 */
export function createInitialBehaviorRegistry(): BehaviorRegistryResult {
	return createBehaviorRegistry(INITIAL_BEHAVIOR_DESCRIPTORS);
}

const initialRegistryResult = createInitialBehaviorRegistry();
if (!initialRegistryResult.ok) {
	throw new Error(
		`Initial behavior registry failed validation: ${JSON.stringify(initialRegistryResult.issues)}`
	);
}

/** The shared, immutable initial-coverage registry (Story B full set). */
export const initialBehaviorRegistry: BehaviorRegistry = initialRegistryResult.registry;

/** Convenience re-export of the initial registry's id list. */
export function listInitialBehaviorIds(): readonly BehaviorId[] {
	return initialBehaviorRegistry.listBehaviorIds();
}
