/**
 * RFC-4401 Story A — family fixture manifest for the rule-family migration
 * harness.
 *
 * Target boundary: `tests/harness/` is migration-only tooling. It never
 * enters the runtime bundle and never imports runtime modules — this file has
 * **zero runtime imports** (type-only imports are erased at compile time), so
 * it can be loaded by Vitest, by plain Node (type stripping), or by the
 * `scripts/check-family-fixture-manifest.mjs` checker without a bundler.
 *
 * The manifest pins down, per semantic family, which existing fixtures
 * represent it, which registered Profile behavior they must exercise, which
 * pure-data Profile assertions the old/new dual-run comparison must honor,
 * and which diff categories are pre-approved as explained differences.
 *
 * Story A invariants enforced by {@link validateFamilyFixtureManifest}
 * (fail-closed: any issue means `ok: false` and no manifest is usable):
 * - every entry's fixture path is non-empty, relative, inside
 *   `tests/fixtures/`, and unique across the whole manifest (one fixture can
 *   never belong to two families);
 * - family and behavior id come from closed, injected sets (no unknown
 *   family, no unknown behavior id, behavior kind must fit the family);
 * - Profile assertions are pure data (node kind + minimum count), never DOM
 *   handles or extracted page values;
 * - allowed differences are closed-set diff categories with a non-empty
 *   human-reviewed reason, duplicate-free per entry;
 * - the manifest covers all Story A families (math, code, media, footnote,
 *   callout) with at least one fixture each;
 * - the manifest never writes or updates expected output — reading it is a
 *   pure operation and the checker only *fails* on drift, it never fixes it.
 */

import type { ProfileNodeKind } from '../../src/profile/nodes';

/** Closed set of Story A migration families (RFC-4401). */
export const FAMILY_FIXTURE_FAMILIES = Object.freeze([
	'math',
	'code',
	'media',
	'footnote',
	'callout'
] as const);

/** One Story A migration family. */
export type FamilyFixtureFamily = (typeof FAMILY_FIXTURE_FAMILIES)[number];

/**
 * Closed set of Profile node kinds each family migrates. A manifest entry's
 * behavior id must resolve (via the injected behavior-kind lookup) to one of
 * its family's kinds, so a fixture annotated `footnote` can never reference
 * `behavior.image.default`.
 */
export const FAMILY_PROFILE_KINDS: Readonly<Record<FamilyFixtureFamily, readonly ProfileNodeKind[]>> =
	Object.freeze({
		math: Object.freeze(['mathBlock', 'mathInline'] as const),
		code: Object.freeze(['codeBlock', 'codeInline'] as const),
		media: Object.freeze(['image', 'figure'] as const),
		footnote: Object.freeze(['footnoteRef'] as const),
		callout: Object.freeze(['callout'] as const)
	});

/** Closed set of diff categories the dual-run harness distinguishes. */
export const FAMILY_DIFF_CATEGORIES = Object.freeze([
	'structural',
	'semantic',
	'diagnostic',
	'serialization'
] as const);

/** One diff category the old/new comparison may report. */
export type FamilyDiffCategory = (typeof FAMILY_DIFF_CATEGORIES)[number];

/**
 * Pure-data Profile assertion: the fixture's canonical Profile must contain
 * at least `minCount` nodes of `nodeKind`. No DOM, no page-derived values —
 * only reviewed contract data, mirroring the behavior registry style.
 */
export interface FamilyProfileAssertion {
	/** Closed-set Profile node kind asserted present. */
	readonly nodeKind: ProfileNodeKind;
	/** Minimum node count in the canonical Profile (>= 1). */
	readonly minCount: number;
}

/**
 * A pre-approved difference for the family's old/new dual run: a closed-set
 * diff category plus the reviewed reason why it is acceptable. Anything not
 * listed here is an unexplained diff and blocks family switch (Story C).
 */
export interface FamilyAllowedDifference {
	readonly category: FamilyDiffCategory;
	/** Non-empty human-reviewed rationale; part of the reviewed contract. */
	readonly reason: string;
}

/** One manifest entry: a fixture annotated for one family. */
export interface FamilyFixtureEntry {
	/** Unique fixture path relative to the repository root. */
	readonly fixturePath: string;
	/** Family this fixture belongs to (exactly one). */
	readonly family: FamilyFixtureFamily;
	/** Registered behavior id this fixture must exercise. */
	readonly behaviorId: string;
	/** Pure-data Profile assertions pinning the family semantics. */
	readonly profileAssertions: readonly FamilyProfileAssertion[];
	/** Pre-approved, explained differences for the dual-run diff. */
	readonly allowedDifferences: readonly FamilyAllowedDifference[];
}

/** Closed set of manifest validation issue codes (stable, golden-testable). */
export type FamilyManifestIssueCode =
	| 'manifest-not-array'
	| 'entry-not-object'
	| 'empty-fixture-path'
	| 'absolute-fixture-path'
	| 'invalid-fixture-path'
	| 'duplicate-fixture-path'
	| 'unknown-family'
	| 'unknown-behavior-id'
	| 'behavior-kind-family-mismatch'
	| 'empty-profile-assertions'
	| 'invalid-assertion-node-kind'
	| 'invalid-assertion-min-count'
	| 'invalid-diff-category'
	| 'empty-diff-reason'
	| 'duplicate-diff-category'
	| 'missing-family-coverage';

/** One typed manifest issue, following the registry issue shape. */
export interface FamilyManifestIssue {
	readonly code: FamilyManifestIssueCode;
	/** Human-readable detail; deterministic for a given input. */
	readonly message: string;
	/** Fixture path of the offending entry (empty for manifest-level issues). */
	readonly fixturePath: string;
}

/**
 * Injected validation context. Everything external is a parameter so the
 * module stays pure: no filesystem, no network, no registry import.
 */
export interface FamilyManifestValidationContext {
	/** Known behavior ids (e.g. from the behavior registry or its matrix). */
	readonly knownBehaviorIds: readonly string[];
	/**
	 * Maps behavior id -> Profile kind for family-fit checks. Entries whose
	 * id is missing here fail closed with `behavior-kind-family-mismatch`.
	 */
	readonly behaviorKinds: Readonly<Record<string, ProfileNodeKind>>;
	/** Closed set of valid Profile node kinds (e.g. `PROFILE_NODE_KINDS`). */
	readonly knownNodeKinds: readonly string[];
	/**
	 * Optional fixture-existence probe (e.g. `existsSync` from the checker
	 * script, an in-memory set in unit tests). When omitted, existence is
	 * not checked; when provided, a missing file fails closed.
	 */
	readonly fixtureExists?: (fixturePath: string) => boolean;
}

/** Fail-closed validation result. */
export type FamilyManifestValidationResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly issues: readonly FamilyManifestIssue[] };

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isFamilyFixtureFamily(value: unknown): value is FamilyFixtureFamily {
	return (
		isNonEmptyString(value) && (FAMILY_FIXTURE_FAMILIES as readonly string[]).includes(value)
	);
}

function isFamilyDiffCategory(value: unknown): value is FamilyDiffCategory {
	return isNonEmptyString(value) && (FAMILY_DIFF_CATEGORIES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const FIXTURE_PREFIX = 'tests/fixtures/';
const FIXTURE_SUFFIX = '.html';

function isValidFixturePath(value: string): boolean {
	return (
		value.startsWith(FIXTURE_PREFIX) &&
		value.endsWith(FIXTURE_SUFFIX) &&
		!value.startsWith('/') &&
		!value.includes('\\') &&
		!value.split('/').includes('..') &&
		value.slice(FIXTURE_PREFIX.length, -FIXTURE_SUFFIX.length).length > 0
	);
}

/**
 * The Story A family fixture manifest: reviewed, representative existing
 * fixtures for the math/code/media/footnote/callout families. Deep-frozen on
 * load; treat it as read-only contract data.
 */
export const FAMILY_FIXTURE_MANIFEST: readonly FamilyFixtureEntry[] = deepFreeze([
	// --- math family -------------------------------------------------------
	{
		fixturePath: 'tests/fixtures/math--katex.html',
		family: 'math',
		behaviorId: 'behavior.mathBlock.default',
		profileAssertions: [{ nodeKind: 'mathBlock', minCount: 1 }],
		allowedDifferences: [
			{
				category: 'serialization',
				reason: 'MathML attribute ordering may differ between old and new serializers while the formula value is identical.'
			}
		]
	},
	{
		fixturePath: 'tests/fixtures/math--katex-data-math.html',
		family: 'math',
		behaviorId: 'behavior.mathInline.default',
		profileAssertions: [{ nodeKind: 'mathInline', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/math--mathjax-svg.html',
		family: 'math',
		behaviorId: 'behavior.mathBlock.default',
		profileAssertions: [{ nodeKind: 'mathBlock', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/math--wikipedia-mathml.html',
		family: 'math',
		behaviorId: 'behavior.mathBlock.default',
		profileAssertions: [{ nodeKind: 'mathBlock', minCount: 1 }],
		allowedDifferences: []
	},
	// --- code family -------------------------------------------------------
	{
		fixturePath: 'tests/fixtures/code-blocks--chroma-linenums.html',
		family: 'code',
		behaviorId: 'behavior.codeBlock.default',
		profileAssertions: [{ nodeKind: 'codeBlock', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/codeblocks--hljs-header.html',
		family: 'code',
		behaviorId: 'behavior.codeBlock.default',
		profileAssertions: [{ nodeKind: 'codeBlock', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/codeblocks--rehype-pretty-code.html',
		family: 'code',
		behaviorId: 'behavior.codeBlock.default',
		profileAssertions: [{ nodeKind: 'codeBlock', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/issues--168-links-inside-inline-code.html',
		family: 'code',
		behaviorId: 'behavior.codeInline.default',
		profileAssertions: [{ nodeKind: 'codeInline', minCount: 1 }],
		allowedDifferences: []
	},
	// --- media family ------------------------------------------------------
	{
		fixturePath: 'tests/fixtures/elements--lazy-image.html',
		family: 'media',
		behaviorId: 'behavior.image.default',
		profileAssertions: [{ nodeKind: 'image', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/elements--figure-content-wrapper.html',
		family: 'media',
		behaviorId: 'behavior.figure.default',
		profileAssertions: [{ nodeKind: 'figure', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/elements--embedded-videos.html',
		family: 'media',
		behaviorId: 'behavior.figure.default',
		profileAssertions: [{ nodeKind: 'figure', minCount: 1 }],
		allowedDifferences: [
			{
				category: 'semantic',
				reason: 'Video iframes may map to either a figure child or a resource entry during migration; both preserve the source URL.'
			}
		]
	},
	{
		fixturePath: 'tests/fixtures/issues--227-noscript-lazy-images.html',
		family: 'media',
		behaviorId: 'behavior.image.default',
		profileAssertions: [{ nodeKind: 'image', minCount: 1 }],
		allowedDifferences: []
	},
	// --- footnote family ---------------------------------------------------
	{
		fixturePath: 'tests/fixtures/footnotes--hr-sup-numbered.html',
		family: 'footnote',
		behaviorId: 'behavior.footnoteRef.default',
		profileAssertions: [{ nodeKind: 'footnoteRef', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/footnotes--wikipedia-references.html',
		family: 'footnote',
		behaviorId: 'behavior.footnoteRef.default',
		profileAssertions: [{ nodeKind: 'footnoteRef', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/footnotes--pulldown-cmark-footnote-definition.html',
		family: 'footnote',
		behaviorId: 'behavior.footnoteRef.default',
		profileAssertions: [{ nodeKind: 'footnoteRef', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/issues--144-arxiv-footnote-marks.html',
		family: 'footnote',
		behaviorId: 'behavior.footnoteRef.default',
		profileAssertions: [{ nodeKind: 'footnoteRef', minCount: 1 }],
		allowedDifferences: []
	},
	// --- callout family ----------------------------------------------------
	{
		fixturePath: 'tests/fixtures/callouts--obsidian-publish-callouts.html',
		family: 'callout',
		behaviorId: 'behavior.callout.default',
		profileAssertions: [{ nodeKind: 'callout', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/elements--bootstrap-alerts.html',
		family: 'callout',
		behaviorId: 'behavior.callout.default',
		profileAssertions: [{ nodeKind: 'callout', minCount: 1 }],
		allowedDifferences: []
	},
	{
		fixturePath: 'tests/fixtures/elements--hugo-admonitions.html',
		family: 'callout',
		behaviorId: 'behavior.callout.default',
		profileAssertions: [{ nodeKind: 'callout', minCount: 1 }],
		allowedDifferences: []
	}
]);

/** Recursively freeze a JSON-shaped value; returns the same reference frozen. */
export function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object') {
		for (const key of Object.keys(value as Record<string, unknown>)) {
			deepFreeze((value as Record<string, unknown>)[key]);
		}
		Object.freeze(value);
	}
	return value;
}

/**
 * Deterministic read: returns the manifest entries sorted lexicographically
 * by fixture path (ties broken by family, which cannot occur in a valid
 * manifest because paths are unique). The returned array is a fresh copy, so
 * callers cannot mutate the frozen manifest through it.
 */
export function readFamilyFixtureManifest(
	manifest: readonly FamilyFixtureEntry[] = FAMILY_FIXTURE_MANIFEST
): readonly FamilyFixtureEntry[] {
	return sortFamilyFixtureEntries(manifest);
}

/** Deterministic sort by fixture path, then family. Pure, non-mutating. */
export function sortFamilyFixtureEntries(
	manifest: readonly FamilyFixtureEntry[]
): readonly FamilyFixtureEntry[] {
	return [...manifest].sort((a, b) => {
		if (a.fixturePath !== b.fixturePath) {
			return a.fixturePath < b.fixturePath ? -1 : 1;
		}
		if (a.family !== b.family) {
			return a.family < b.family ? -1 : 1;
		}
		return 0;
	});
}

/**
 * Validate a family fixture manifest. Fail-closed: any single issue yields
 * `{ ok: false }` with the full deterministic issue list; there is no partial
 * acceptance. Unknown input shapes are rejected (values arrive as `unknown`
 * at the boundary, per the engineering constraints).
 */
export function validateFamilyFixtureManifest(
	manifest: readonly unknown[],
	context: FamilyManifestValidationContext
): FamilyManifestValidationResult {
	const issues: FamilyManifestIssue[] = [];

	if (!Array.isArray(manifest)) {
		return {
			ok: false,
			issues: [
				{
					code: 'manifest-not-array',
					message: 'Family fixture manifest must be an array of entries.',
					fixturePath: ''
				}
			]
		};
	}

	const knownBehaviorIds = new Set(context.knownBehaviorIds);
	const knownNodeKinds = new Set(context.knownNodeKinds);
	const seenPaths = new Map<string, string>();

	for (const rawEntry of manifest) {
		if (!isRecord(rawEntry)) {
			issues.push({
				code: 'entry-not-object',
				message: 'Every manifest entry must be a plain object.',
				fixturePath: ''
			});
			continue;
		}

		const fixturePath = rawEntry['fixturePath'];
		const entryLabel = isNonEmptyString(fixturePath) ? fixturePath : '<missing path>';
		const push = (code: FamilyManifestIssueCode, message: string): void => {
			issues.push({ code, message, fixturePath: entryLabel });
		};

		if (!isNonEmptyString(fixturePath)) {
			push('empty-fixture-path', 'Entry must declare a non-empty fixture path.');
		} else {
			if (fixturePath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(fixturePath)) {
				push(
					'absolute-fixture-path',
					`Fixture path '${fixturePath}' must be relative to the repository root.`
				);
			}
			if (!isValidFixturePath(fixturePath)) {
				push(
					'invalid-fixture-path',
					`Fixture path '${fixturePath}' must point at a '${FIXTURE_PREFIX}*.html' file without '..' segments.`
				);
			}
			const previousFamily = seenPaths.get(fixturePath);
			if (previousFamily !== undefined) {
				push(
					'duplicate-fixture-path',
					`Fixture '${fixturePath}' is already claimed by family '${previousFamily}'; a fixture may belong to exactly one family.`
				);
			} else {
				seenPaths.set(fixturePath, isNonEmptyString(rawEntry['family']) ? rawEntry['family'] : '?');
			}
			if (context.fixtureExists && !context.fixtureExists(fixturePath)) {
				push(
					'invalid-fixture-path',
					`Fixture file '${fixturePath}' does not exist in the repository.`
				);
			}
		}

		const family = rawEntry['family'];
		if (!isFamilyFixtureFamily(family)) {
			push(
				'unknown-family',
				`Entry must declare one of the known families: ${FAMILY_FIXTURE_FAMILIES.join(', ')}.`
			);
			continue;
		}
		const familyKinds: readonly ProfileNodeKind[] = FAMILY_PROFILE_KINDS[family];

		const behaviorId = rawEntry['behaviorId'];
		if (!isNonEmptyString(behaviorId)) {
			push('unknown-behavior-id', 'Entry must declare a non-empty behavior id.');
		} else if (!knownBehaviorIds.has(behaviorId)) {
			push(
				'unknown-behavior-id',
				`Behavior id '${behaviorId}' is not registered in the behavior registry.`
			);
		} else {
			const behaviorKind = context.behaviorKinds[behaviorId];
			if (behaviorKind === undefined) {
				push(
					'behavior-kind-family-mismatch',
					`Profile kind of behavior '${behaviorId}' is unknown to the validation context.`
				);
			} else if (!familyKinds.includes(behaviorKind)) {
				push(
					'behavior-kind-family-mismatch',
					`Behavior '${behaviorId}' produces kind '${behaviorKind}' which does not belong to family '${family}'.`
				);
			}
		}

		const assertions = rawEntry['profileAssertions'];
		if (!Array.isArray(assertions) || assertions.length === 0) {
			push(
				'empty-profile-assertions',
				'Entry must declare at least one pure-data Profile assertion.'
			);
		} else {
			for (const rawAssertion of assertions) {
				if (!isRecord(rawAssertion)) {
					push('invalid-assertion-node-kind', 'Each Profile assertion must be an object.');
					continue;
				}
				const nodeKind: unknown = rawAssertion['nodeKind'];
				if (
					!isNonEmptyString(nodeKind) ||
					!knownNodeKinds.has(nodeKind)
				) {
					push(
						'invalid-assertion-node-kind',
						`Profile assertion node kind '${String(nodeKind)}' is not a closed-set Profile kind.`
					);
				} else if (!familyKinds.includes(nodeKind as ProfileNodeKind)) {
					push(
						'invalid-assertion-node-kind',
						`Profile assertion node kind '${nodeKind}' does not belong to family '${family}'.`
					);
				}
				const minCount = rawAssertion['minCount'];
				if (typeof minCount !== 'number' || !Number.isInteger(minCount) || minCount < 1) {
					push(
						'invalid-assertion-min-count',
						'Profile assertion minCount must be an integer >= 1.'
					);
				}
			}
		}

		const differences = rawEntry['allowedDifferences'];
		if (Array.isArray(differences)) {
			const seenCategories = new Set<string>();
			for (const rawDifference of differences) {
				if (!isRecord(rawDifference)) {
					push('invalid-diff-category', 'Each allowed difference must be an object.');
					continue;
				}
				const category: unknown = rawDifference['category'];
				if (!isFamilyDiffCategory(category)) {
					push(
						'invalid-diff-category',
						`Allowed difference category '${String(category)}' is not one of: ${FAMILY_DIFF_CATEGORIES.join(', ')}.`
					);
				} else if (seenCategories.has(category)) {
					push(
						'duplicate-diff-category',
						`Allowed difference category '${category}' is declared more than once.`
					);
				} else {
					seenCategories.add(category);
				}
				if (!isNonEmptyString(rawDifference['reason'])) {
					push(
						'empty-diff-reason',
						'Every allowed difference must carry a non-empty reviewed reason.'
					);
				}
			}
		} else {
			push('invalid-diff-category', 'allowedDifferences must be an array (possibly empty).');
		}
	}

	const coveredFamilies = new Set(
		manifest
			.filter(isRecord)
			.map((entry) => entry['family'])
			.filter(isFamilyFixtureFamily)
	);
	for (const family of FAMILY_FIXTURE_FAMILIES) {
		if (!coveredFamilies.has(family)) {
			issues.push({
				code: 'missing-family-coverage',
				message: `Story A requires at least one fixture for family '${family}'.`,
				fixturePath: ''
			});
		}
	}

	return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
