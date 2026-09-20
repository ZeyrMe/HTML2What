/**
 * RFC-3201 Story C — cross-module behavior integrity contract.
 *
 * The manifest binds every registered behavior to the modules that must know
 * about it:
 *
 * - a *validator mapping*: the Profile kind the behavior produces must be
 *   covered by the DOM-free Profile validator (`src/profile/validation`);
 * - a *canonicalizer placeholder*: RFC-3202 will register real canonicalizer
 *   modules; until then every behavior carries the stable machine-checkable
 *   placeholder {@link CANONICALIZER_PLACEHOLDER} (`pending:rfc-3202`);
 * - an *exporter capability placeholder*: RFC-5201 will register the real
 *   capability matrix; until then every behavior carries the stable
 *   placeholder {@link EXPORTER_CAPABILITY_PLACEHOLDER} (`pending:rfc-5201`);
 * - at least one *acceptance test reference* pointing at the test file(s)
 *   that pin the behavior's registry contract.
 *
 * The placeholders are deliberately status strings, not fake module ids or
 * stub implementations: nothing downstream may dispatch on them, and the CI
 * gate fails closed if a behavior is missing any of the four bindings.
 *
 * Module constraints (same as the rest of `src/profile/behaviors`):
 * - DOM-free, no filesystem/network access; the manifest is pure frozen data
 *   derived from the registry plus the closed kind set.
 * - Filesystem-dependent checks (fixture/test files actually existing on
 *   disk) belong to `scripts/check-behavior-contract.mjs`, which reads this
 *   same module as its single source of truth.
 * - Future RFCs plug in by replacing the placeholder status per behavior via
 *   `buildBehaviorContract` extension points; no pipeline, orchestrator,
 *   handler or exporter code is touched by this contract.
 */

import { PROFILE_NODE_KINDS } from '../nodes';
import type { ProfileNodeKind } from '../nodes';

/** Re-export so CI consumers get the closed kind set from one module. */
export { PROFILE_NODE_KINDS };
import { initialBehaviorRegistry } from './registry';
import type { BehaviorRegistry } from './registry';
import type { BehaviorId } from './types';

/** One manifest entry binding a single behavior across modules. */
export interface BehaviorContractEntry {
	/** Registered behavior id this entry binds. */
	readonly behaviorId: BehaviorId;
	/** Profile kind the behavior produces (must be in the closed set). */
	readonly profileKind: ProfileNodeKind;
	/** Validator binding: the kind must be covered by this module. */
	readonly validatorMapping: {
		readonly module: string;
		readonly kind: ProfileNodeKind;
	};
	/** RFC-3202 binding: placeholder status until the real canonicalizers land. */
	readonly canonicalizerStatus: string;
	/** RFC-5201 binding: placeholder status until the real capability matrix lands. */
	readonly exporterCapabilityStatus: string;
	/** Non-empty acceptance-test file references pinning the behavior. */
	readonly testRefs: readonly string[];
}

/** One typed contract issue, following the registry issue shape. */
export interface BehaviorContractIssue {
	readonly code: BehaviorContractIssueCode;
	readonly behaviorId: string;
	readonly message: string;
}

/**
 * Stable canonicalizer placeholder. RFC-3202 (not yet implemented) will
 * replace this status per behavior with `implemented:rfc-3202` plus a real
 * module id; until then every behavior must carry exactly this string.
 */
export const CANONICALIZER_PLACEHOLDER = 'pending:rfc-3202' as const;

/**
 * Stable exporter-capability placeholder. RFC-5201 (not yet implemented)
 * will replace this status per behavior with `implemented:rfc-5201` plus a
 * real capability-matrix entry; until then every behavior must carry exactly
 * this string.
 */
export const EXPORTER_CAPABILITY_PLACEHOLDER = 'pending:rfc-5201' as const;

/** Status values the CI gate accepts for the canonicalizer binding. */
export type CanonicalizerStatus =
	| typeof CANONICALIZER_PLACEHOLDER
	| `implemented:rfc-3202:${string}`;

/** Status values the CI gate accepts for the exporter-capability binding. */
export type ExporterCapabilityStatus =
	| typeof EXPORTER_CAPABILITY_PLACEHOLDER
	| `implemented:rfc-5201:${string}`;

/** Validator module every behavior's Profile kind must be covered by. */
export const PROFILE_VALIDATOR_MODULE = 'src/profile/validation/validator.ts';

/** Acceptance-test files pinning the registry contract for all behaviors. */
const COVERAGE_TEST_REF = 'tests/unit/behavior-coverage.test.ts';

/** Extra acceptance-test files for the Story A minimal entries. */
const REGISTRY_TEST_REF = 'tests/unit/behavior-registry.test.ts';

const STORY_A_KINDS: ReadonlySet<ProfileNodeKind> = new Set([
	'heading',
	'paragraph',
	'text',
]);

const TEST_REF_PATTERN = /^tests\/unit\/[a-z0-9][a-z0-9.-]*\.test\.ts$/;

/** Frozen manifest: one contract entry per registered behavior, sorted by id. */
export interface BehaviorContract {
	readonly entries: readonly BehaviorContractEntry[];
	/** Entry lookup by behavior id. */
	getEntry(id: BehaviorId): BehaviorContractEntry | undefined;
	/** Entries covering one Profile kind (usually exactly one). */
	getEntriesByKind(kind: ProfileNodeKind): readonly BehaviorContractEntry[];
}

/** Result of manifest validation: either the manifest or all issues. */
export type BehaviorContractResult =
	| { readonly ok: true; readonly contract: BehaviorContract }
	| { readonly ok: false; readonly issues: readonly BehaviorContractIssue[] };

/** Closed set of contract issue codes (stable, golden-testable). */
export type BehaviorContractIssueCode =
	| 'missing-behavior'
	| 'unknown-behavior'
	| 'duplicate-behavior'
	| 'unknown-profile-kind'
	| 'profile-kind-mismatch'
	| 'kind-without-behavior'
	| 'missing-validator-mapping'
	| 'validator-kind-mismatch'
	| 'missing-canonicalizer-placeholder'
	| 'missing-capability-placeholder'
	| 'missing-test-reference'
	| 'invalid-test-ref'
	| 'missing-fixture-ref';

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isValidCanonicalizerStatus(value: string): value is CanonicalizerStatus {
	return value === CANONICALIZER_PLACEHOLDER || /^implemented:rfc-3202:[a-z0-9/.-]+$/.test(value);
}

function isValidCapabilityStatus(value: string): value is ExporterCapabilityStatus {
	return value === EXPORTER_CAPABILITY_PLACEHOLDER || /^implemented:rfc-5201:[a-z0-9/.-]+$/.test(value);
}

/**
 * Build and validate a behavior contract for one registry. Fail-closed with a
 * deterministic issue list (sorted by code, then behavior id, then detail):
 *
 * - `missing-behavior`: a registry behavior has no manifest entry.
 * - `unknown-behavior`: a manifest entry references an unregistered id.
 * - `duplicate-behavior`: a manifest entry id appears twice.
 * - `unknown-profile-kind`: an entry declares a kind outside the closed set.
 * - `kind-without-behavior`: a closed-set kind has no registry behavior and
 *   therefore no manifest entry.
 * - `missing-validator-mapping`: the entry lacks a validator mapping.
 * - `missing-canonicalizer-placeholder` /
 *   `missing-capability-placeholder`: the entry's status string is missing or
 *   not one of the stable accepted values.
 * - `missing-test-reference` / `invalid-test-ref`: no acceptance test or a
 *   malformed test path.
 * - `missing-fixture-ref`: the underlying descriptor declares no fixture.
 */
export function buildBehaviorContract(
	entries: readonly BehaviorContractEntry[],
	registry: BehaviorRegistry
): BehaviorContractResult {
	const issues: BehaviorContractIssue[] = [];
	const push = (
		code: BehaviorContractIssueCode,
		behaviorId: string,
		message: string
	): void => {
		issues.push({ code, behaviorId, message });
	};

	const registeredIds = new Set<BehaviorId>(registry.listBehaviorIds());
	const seenIds = new Set<BehaviorId>();

	for (const entry of entries) {
		const id = entry?.behaviorId;
		if (!isNonEmptyString(id)) {
			push('unknown-behavior', '', 'contract entry without a behavior id');
			continue;
		}
		if (seenIds.has(id)) {
			push('duplicate-behavior', id, `behavior '${id}' appears more than once in the contract`);
			continue;
		}
		seenIds.add(id);
		if (!registeredIds.has(id)) {
			push('unknown-behavior', id, `behavior '${id}' is not registered in the behavior registry`);
		}

		const kind = entry.profileKind;
		if (typeof kind !== 'string' || !PROFILE_NODE_KINDS.includes(kind as ProfileNodeKind)) {
			push('unknown-profile-kind', id, `entry '${id}' declares unknown Profile kind '${String(kind)}'`);
		}

		if (entry.validatorMapping?.module !== PROFILE_VALIDATOR_MODULE) {
			push('missing-validator-mapping', id, `entry '${id}' must map to the Profile validator module`);
		}
		if (entry.validatorMapping !== undefined && entry.validatorMapping.kind !== kind) {
			push('validator-kind-mismatch', id, `entry '${id}' maps validator kind '${String(entry.validatorMapping.kind)}' but declares '${String(kind)}'`);
		}

		if (!isNonEmptyString(entry.canonicalizerStatus) || !isValidCanonicalizerStatus(entry.canonicalizerStatus)) {
			push('missing-canonicalizer-placeholder', id, `entry '${id}' lacks a stable canonicalizer status ('${CANONICALIZER_PLACEHOLDER}' until RFC-3202 lands)`);
		}

		if (!isNonEmptyString(entry.exporterCapabilityStatus) || !isValidCapabilityStatus(entry.exporterCapabilityStatus)) {
			push('missing-capability-placeholder', id, `entry '${id}' lacks a stable exporter capability status ('${EXPORTER_CAPABILITY_PLACEHOLDER}' until RFC-5201 lands)`);
		}

		const testRefs = entry.testRefs;
		if (!Array.isArray(testRefs) || testRefs.length === 0) {
			push('missing-test-reference', id, `entry '${id}' must reference at least one acceptance test`);
		} else {
			for (const ref of testRefs) {
				if (!isNonEmptyString(ref) || !TEST_REF_PATTERN.test(ref)) {
					push('invalid-test-ref', id, `entry '${id}' has invalid test reference '${String(ref)}'`);
				}
			}
		}

		const descriptor = registry.getBehavior(id);
		if (descriptor !== undefined) {
			if (descriptor.profileKind !== kind) {
				push('profile-kind-mismatch', id, `entry '${id}' declares '${String(kind)}' but registry declares '${descriptor.profileKind}'`);
			}
			if (descriptor.fixtureRefs.length === 0) {
				push('missing-fixture-ref', id, `behavior '${id}' declares no fixture`);
			}
		}
	}

	for (const id of registeredIds) {
		if (!seenIds.has(id)) {
			push('missing-behavior', id, `registered behavior '${id}' has no contract entry`);
		}
	}

	const coveredKinds = new Set<ProfileNodeKind>(
		registry.listBehaviors().map((descriptor) => descriptor.profileKind)
	);
	for (const kind of PROFILE_NODE_KINDS) {
		if (!coveredKinds.has(kind)) {
			push('kind-without-behavior', '', `Profile kind '${kind}' has no registered behavior`);
		}
	}

	if (issues.length > 0) {
		issues.sort((a, b) =>
			a.code < b.code ? -1 : a.code > b.code ? 1 : a.behaviorId < b.behaviorId ? -1 : a.behaviorId > b.behaviorId ? 1 : 0
		);
		return { ok: false, issues: Object.freeze(issues) };
	}

	const frozen = Object.freeze(
		[...entries]
			.map((entry): BehaviorContractEntry =>
				Object.freeze({
					behaviorId: entry.behaviorId,
					profileKind: entry.profileKind,
					validatorMapping: Object.freeze({ ...entry.validatorMapping }),
					canonicalizerStatus: entry.canonicalizerStatus,
					exporterCapabilityStatus: entry.exporterCapabilityStatus,
					testRefs: Object.freeze([...entry.testRefs])
				})
			)
			.sort((a, b) =>
				a.behaviorId < b.behaviorId ? -1 : a.behaviorId > b.behaviorId ? 1 : 0
			)
	);
	const byId = new Map<BehaviorId, BehaviorContractEntry>(frozen.map((entry) => [entry.behaviorId, entry]));
	const byKind = new Map<ProfileNodeKind, readonly BehaviorContractEntry[]>();
	for (const kind of new Set(frozen.map((entry) => entry.profileKind))) {
		byKind.set(kind, Object.freeze(frozen.filter((entry) => entry.profileKind === kind)));
	}
	const emptyEntries = Object.freeze([]) as readonly BehaviorContractEntry[];
	const contract: BehaviorContract = {
		entries: frozen,
		getEntry: (id: BehaviorId): BehaviorContractEntry | undefined => byId.get(id),
		getEntriesByKind: (kind: ProfileNodeKind): readonly BehaviorContractEntry[] =>
			byKind.get(kind) ?? emptyEntries,
	};
	Object.freeze(contract);
	return { ok: true, contract };
}

/**
 * Derive the initial 24-kind manifest from the initial behavior registry:
 * one entry per behavior with the validator mapping, both placeholders, and
 * the acceptance-test references that pin the registry contract today.
 */
export function buildInitialBehaviorContractEntries(): readonly BehaviorContractEntry[] {
	return initialBehaviorRegistry.listBehaviors().map((descriptor): BehaviorContractEntry => {
		const kind = descriptor.profileKind;
		const testRefs: readonly string[] = STORY_A_KINDS.has(kind)
			? [COVERAGE_TEST_REF, REGISTRY_TEST_REF]
			: [COVERAGE_TEST_REF];
		return Object.freeze({
			behaviorId: descriptor.id,
			profileKind: kind,
			validatorMapping: Object.freeze({ module: PROFILE_VALIDATOR_MODULE, kind }),
			canonicalizerStatus: CANONICALIZER_PLACEHOLDER,
			exporterCapabilityStatus: EXPORTER_CAPABILITY_PLACEHOLDER,
			testRefs: Object.freeze(testRefs),
		});
	});
}

/** Validate and build the initial manifest; fail-closed like the registry. */
export function buildInitialBehaviorContract(): BehaviorContractResult {
	return buildBehaviorContract(buildInitialBehaviorContractEntries(), initialBehaviorRegistry);
}

const initialContractResult = buildInitialBehaviorContract();
if (!initialContractResult.ok) {
	throw new Error(
		`Initial behavior contract failed validation: ${JSON.stringify(initialContractResult.issues)}`
	);
}

/** The shared, immutable initial behavior contract (Story C). */
export const initialBehaviorContract: BehaviorContract = initialContractResult.contract;

/** Convenience re-export: fixture paths the CI gate must find on disk. */
export function listInitialBehaviorFixtureRefs(): readonly string[] {
	const refs = new Set<string>();
	for (const descriptor of initialBehaviorRegistry.listBehaviors()) {
		for (const ref of descriptor.fixtureRefs) refs.add(ref);
	}
	return Object.freeze([...refs].sort());
}

/** Convenience re-export: test paths the CI gate must find on disk. */
export function listInitialBehaviorTestRefs(): readonly string[] {
	const refs = new Set<string>();
	for (const entry of initialBehaviorContract.entries) {
		for (const ref of entry.testRefs) refs.add(ref);
	}
	return Object.freeze([...refs].sort());
}
