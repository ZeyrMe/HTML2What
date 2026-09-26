/**
 * RFC-5201 Story A — Exporter capability registry (runtime validation).
 *
 * Validates {@link CapabilityDescriptor} entries against the schema in
 * `types.ts` and builds an immutable registry:
 *
 * - Fail-closed validation: unknown format, unknown behavior id (checked
 *   against the injected closed set), unknown capability level, unknown
 *   fallback strategy, duplicate (format x behavior) keys, missing or
 *   unreadable fallback, empty loss details on `approximate`/`unsupported`
 *   (and non-empty loss details on `exact`), malformed feature keys and
 *   fixture refs all abort registration; callers get the full deterministic
 *   issue list (or a thrown `RangeError` via {@link assertValidCapabilities}).
 * - The closed sets are reused, not reinvented: capability levels come
 *   from `../contracts` (RFC-5101 Story A) and the five built-in capability
 *   formats from `./formats` (RFC-5201 Story B; RFC-6201 Story D-6 aligned
 *   it exactly with the registered `ExportFormat` set) at runtime; the
 *   RFC-3201 fallback-strategy closed set is mirrored as a literal table
 *   pinned by a compile-time identity check, because the exporter module
 *   boundary allows `profile/behaviors/types` type-only.
 * - The known behavior ids are injected per registration call (Story B
 *   passes `initialBehaviorRegistry.listBehaviorIds()`); this module never
 *   imports the behavior registry, DOM implementations or host globals.
 * - Registered data is deeply frozen, freshly copied (no aliasing to caller
 *   input) and deterministically sorted by (format, behaviorId), so lookups
 *   and golden tests are stable.
 */

import { CAPABILITY_LEVELS } from '../contracts';
import type { ExporterCapabilityLevel } from '../contracts';
import { CAPABILITY_FORMATS, isCapabilityFormat } from './formats';
import type { CapabilityFormat } from './formats';
import type { BehaviorFallbackStrategy } from '../../profile/behaviors/types';
import type {
	CapabilityDescriptor,
	CapabilityGranularity,
	CapabilityFallback,
	CapabilityRegistryIssue,
} from './types';

export type {
	CapabilityDescriptor,
	CapabilityGranularity,
	CapabilityFallback,
	CapabilityRegistryIssue,
	CapabilityIssueCode,
} from './types';

/** `true` exactly when `Mirror` and `Closed` are the identical union. */
type ClosedSetIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;

/**
 * Runtime mirror of the RFC-3201 `BehaviorFallbackStrategy` closed set. The
 * exporter module boundary forbids runtime imports from `profile/*`, so the
 * literals are mirrored here (like `contracts.ts` does) and pinned to the
 * imported type by a bidirectional compile-time identity check: if the
 * source closed set changes without updating the mirror, this file stops
 * compiling.
 */
const BEHAVIOR_FALLBACK_STRATEGIES = Object.freeze([
	'plain-text',
	'html-passthrough',
	'omit'
] as const);

const BEHAVIOR_FALLBACK_STRATEGIES_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof BEHAVIOR_FALLBACK_STRATEGIES)[number],
	BehaviorFallbackStrategy
> = true;
void BEHAVIOR_FALLBACK_STRATEGIES_MATCH_CLOSED_SET;

/** Canonical behavior id format: `behavior.<kind>.<kebab-case-name>`. */
const BEHAVIOR_ID_PATTERN = /^behavior\.[a-z][a-zA-Z0-9]*\.[a-z0-9]+(-[a-z0-9]+)*$/;
/** Feature-key format: `feature.<kebab-case-name>`. */
const FEATURE_KEY_PATTERN = /^feature\.[a-z0-9]+(-[a-z0-9]+)*$/;
/** Fixture refs are repo-relative fixture paths, like the behavior registry. */
const FIXTURE_REF_PATTERN = /^tests\/fixtures\/[a-z0-9][a-z0-9.-]*\.html$/;

const GRANULARITIES: ReadonlySet<string> = new Set<string>(['behavior', 'feature']);

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isGranularityValue(value: unknown): value is CapabilityGranularity {
	return typeof value === 'string' && GRANULARITIES.has(value);
}

function isCapabilityLevelValue(value: unknown): value is ExporterCapabilityLevel {
	if (typeof value !== 'string') return false;
	for (const level of CAPABILITY_LEVELS) {
		if (level === value) return true;
	}
	return false;
}

function isBehaviorFallbackStrategyValue(value: unknown): value is BehaviorFallbackStrategy {
	if (typeof value !== 'string') return false;
	for (const strategy of BEHAVIOR_FALLBACK_STRATEGIES) {
		if (strategy === value) return true;
	}
	return false;
}

/** Deterministic primary-key ordering: (format, behaviorId). */
function byKey(a: CapabilityDescriptor, b: CapabilityDescriptor): number {
	if (a.format !== b.format) return a.format < b.format ? -1 : 1;
	return a.behaviorId < b.behaviorId ? -1 : a.behaviorId > b.behaviorId ? 1 : 0;
}

function descriptorKey(format: unknown, behaviorId: unknown): string {
	const formatPart = isNonEmptyString(format) ? format : '';
	const behaviorPart = isNonEmptyString(behaviorId) ? behaviorId : '';
	return `${formatPart}::${behaviorPart}`;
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

/** Build a fresh, deeply frozen copy of a descriptor (no aliasing to input). */
function freezeDescriptor(descriptor: CapabilityDescriptor): CapabilityDescriptor {
	return deepFreeze({
		format: descriptor.format,
		behaviorId: descriptor.behaviorId,
		level: descriptor.level,
		granularity: descriptor.granularity,
		...(descriptor.granularity === 'feature' && descriptor.featureKey !== undefined
			? { featureKey: descriptor.featureKey }
			: {}),
		fallback: { strategy: descriptor.fallback.strategy, summary: descriptor.fallback.summary },
		lossDetails: [...descriptor.lossDetails],
		fixtureRefs: [...descriptor.fixtureRefs],
	});
}

/**
 * Validate one descriptor in isolation against the injected closed set of
 * known behavior ids. Issues are pushed in a fixed field order so the issue
 * list is deterministic and golden-testable. Fallback is required for every
 * level: `exact` entries still declare what the format does when it cannot
 * keep the native structure (fail-closed on missing fallback).
 */
export function validateCapabilityDescriptor(
	descriptor: CapabilityDescriptor,
	knownBehaviorIds: readonly string[]
): readonly CapabilityRegistryIssue[] {
	const issues: CapabilityRegistryIssue[] = [];
	if (descriptor === null || typeof descriptor !== 'object') {
		return Object.freeze([
			{
				code: 'invalid-descriptor-shape',
				message: 'Capability descriptor must be a non-null object.',
				descriptorKey: '',
			},
		]);
	}

	const { format, behaviorId, level, granularity, featureKey, fallback, lossDetails, fixtureRefs } =
		descriptor;
	const key = descriptorKey(format, behaviorId);

	if (!isCapabilityFormat(format)) {
		issues.push({
			code: 'invalid-format',
			message: `Capability descriptor '${key}' declares unknown export format '${String(format)}'.`,
			descriptorKey: key,
		});
	}

	if (!isNonEmptyString(behaviorId) || !BEHAVIOR_ID_PATTERN.test(behaviorId)) {
		issues.push({
			code: 'invalid-behavior-id-format',
			message: `Capability descriptor '${key}' declares behavior id '${String(behaviorId)}' that does not match behavior.<kind>.<name>.`,
			descriptorKey: key,
		});
	} else if (!knownBehaviorIds.includes(behaviorId)) {
		issues.push({
			code: 'unknown-behavior-id',
			message: `Capability descriptor '${key}' references behavior '${behaviorId}' that is not registered in the injected behavior id set.`,
			descriptorKey: key,
		});
	}

	if (!isCapabilityLevelValue(level)) {
		issues.push({
			code: 'invalid-capability-level',
			message: `Capability descriptor '${key}' declares unknown capability level '${String(level)}'.`,
			descriptorKey: key,
		});
	}

	if (!isGranularityValue(granularity)) {
		issues.push({
			code: 'invalid-granularity',
			message: `Capability descriptor '${key}' declares unknown granularity '${String(granularity)}'.`,
			descriptorKey: key,
		});
	} else if (granularity === 'feature') {
		if (!isNonEmptyString(featureKey)) {
			issues.push({
				code: 'missing-feature-key',
				message: `Capability descriptor '${key}' uses feature granularity but declares no featureKey.`,
				descriptorKey: key,
			});
		} else if (!FEATURE_KEY_PATTERN.test(featureKey)) {
			issues.push({
				code: 'invalid-feature-key',
				message: `Capability descriptor '${key}' declares featureKey '${featureKey}' that does not match feature.<kebab-case-name>.`,
				descriptorKey: key,
			});
		}
	} else if (featureKey !== undefined) {
		issues.push({
			code: 'forbidden-feature-key',
			message: `Capability descriptor '${key}' uses behavior granularity but declares featureKey '${String(featureKey)}'.`,
			descriptorKey: key,
		});
	}

	if (fallback === null || typeof fallback !== 'object') {
		issues.push({
			code: 'missing-fallback',
			message: `Capability descriptor '${key}' declares no fallback object; every capability must declare a readable fallback.`,
			descriptorKey: key,
		});
	} else {
		const fallbackValue = fallback as CapabilityFallback;
		if (!isBehaviorFallbackStrategyValue(fallbackValue.strategy)) {
			issues.push({
				code: 'invalid-fallback-strategy',
				message: `Capability descriptor '${key}' declares unknown fallback strategy '${String(fallbackValue.strategy)}'.`,
				descriptorKey: key,
			});
		}
		if (!isNonEmptyString(fallbackValue.summary)) {
			issues.push({
				code: 'empty-fallback-summary',
				message: `Capability descriptor '${key}' declares a fallback with an empty summary; the fallback must be readable.`,
				descriptorKey: key,
			});
		}
	}

	if (!Array.isArray(lossDetails)) {
		issues.push({
			code: 'invalid-loss-details',
			message: `Capability descriptor '${key}' declares lossDetails that is not an array of strings.`,
			descriptorKey: key,
		});
	} else if (lossDetails.some((detail) => !isNonEmptyString(detail))) {
		issues.push({
			code: 'invalid-loss-details',
			message: `Capability descriptor '${key}' declares an empty or non-string loss detail.`,
			descriptorKey: key,
		});
	} else if (level === 'exact') {
		if (lossDetails.length > 0) {
			issues.push({
				code: 'loss-details-on-exact',
				message: `Capability descriptor '${key}' is exact but declares loss details; exact capabilities must not declare loss.`,
				descriptorKey: key,
			});
		}
	} else if (lossDetails.length === 0) {
		issues.push({
			code: 'empty-loss-details',
			message: `Capability descriptor '${key}' is '${String(level)}' but declares no loss details; degraded capabilities must describe what is lost.`,
			descriptorKey: key,
		});
	}

	if (!Array.isArray(fixtureRefs)) {
		issues.push({
			code: 'invalid-fixture-refs',
			message: `Capability descriptor '${key}' declares fixtureRefs that is not an array of strings.`,
			descriptorKey: key,
		});
	} else if (fixtureRefs.length === 0) {
		issues.push({
			code: 'empty-fixture-refs',
			message: `Capability descriptor '${key}' declares no fixture references.`,
			descriptorKey: key,
		});
	} else if (fixtureRefs.some((ref) => !FIXTURE_REF_PATTERN.test(String(ref)))) {
		issues.push({
			code: 'invalid-fixture-refs',
			message: `Capability descriptor '${key}' declares a fixture ref that is not a tests/fixtures/**.html path.`,
			descriptorKey: key,
		});
	}

	return Object.freeze(issues);
}

/** Options for {@link createCapabilityRegistry}. */
export interface CapabilityRegistryOptions {
	/**
	 * Closed set of registered behavior ids (inject
	 * `initialBehaviorRegistry.listBehaviorIds()`); descriptors referencing
	 * ids outside this set are rejected with `unknown-behavior-id`.
	 */
	readonly knownBehaviorIds: readonly string[];
}

/** Result of registering descriptors: either a registry or all issues. */
export type CapabilityRegistryResult =
	| { readonly ok: true; readonly registry: CapabilityRegistry }
	| { readonly ok: false; readonly issues: readonly CapabilityRegistryIssue[] };

/** Read-only, immutable view over the registered capability descriptors. */
export interface CapabilityRegistry {
	/** All descriptors, deterministically sorted by (format, behaviorId). */
	listCapabilities(): readonly CapabilityDescriptor[];
	/** All registered formats, in registry order. */
	listFormats(): readonly CapabilityFormat[];
	/** Descriptor by primary key (format x behaviorId), or `undefined`. */
	getCapability(format: CapabilityFormat, behaviorId: string): CapabilityDescriptor | undefined;
	/** All descriptors for one format, sorted by behaviorId. */
	getCapabilitiesByFormat(format: CapabilityFormat): readonly CapabilityDescriptor[];
	/** All descriptors for one behavior id, sorted by format. */
	getCapabilitiesByBehavior(behaviorId: string): readonly CapabilityDescriptor[];
}

/**
 * Validate a list of descriptors and build a registry. Fail-closed: any
 * per-descriptor issue or cross-descriptor violation (duplicate primary
 * keys, invalid injected `knownBehaviorIds`) yields `ok: false` with the
 * full deterministic issue list and no registry is built.
 */
export function createCapabilityRegistry(
	descriptors: readonly CapabilityDescriptor[],
	options: CapabilityRegistryOptions
): CapabilityRegistryResult {
	const issues: CapabilityRegistryIssue[] = [];

	const knownBehaviorIds = options?.knownBehaviorIds;
	if (
		!Array.isArray(knownBehaviorIds) ||
		knownBehaviorIds.some((id) => !isNonEmptyString(id)) ||
		new Set(knownBehaviorIds).size !== knownBehaviorIds.length
	) {
		issues.push({
			code: 'invalid-known-behavior-ids',
			message:
				'knownBehaviorIds must be a duplicate-free array of non-empty registered behavior ids.',
			descriptorKey: '',
		});
	}
	const knownIds = Array.isArray(knownBehaviorIds) ? knownBehaviorIds : [];

	const seenKeys = new Set<string>();
	for (const descriptor of descriptors) {
		if (descriptor !== null && typeof descriptor === 'object') {
			const key = descriptorKey(descriptor.format, descriptor.behaviorId);
			if (seenKeys.has(key)) {
				issues.push({
					code: 'duplicate-capability-key',
					message: `Capability key '${key}' is registered more than once.`,
					descriptorKey: key,
				});
			} else {
				seenKeys.add(key);
			}
		}
		issues.push(...validateCapabilityDescriptor(descriptor, knownIds));
	}

	if (issues.length > 0) {
		return { ok: false, issues: Object.freeze(issues) };
	}

	const frozen = Object.freeze(descriptors.map(freezeDescriptor).sort(byKey));
	const frozenKeys = new Set(frozen.map((descriptor) => descriptorKey(descriptor.format, descriptor.behaviorId)));
	const byFormat = new Map<CapabilityFormat, readonly CapabilityDescriptor[]>();
	const byBehavior = new Map<string, readonly CapabilityDescriptor[]>();
	for (const format of CAPABILITY_FORMATS) {
		byFormat.set(
			format,
			Object.freeze(frozen.filter((descriptor) => descriptor.format === format))
		);
	}
	for (const behaviorId of new Set(frozen.map((descriptor) => descriptor.behaviorId))) {
		byBehavior.set(
			behaviorId,
			Object.freeze(frozen.filter((descriptor) => descriptor.behaviorId === behaviorId))
		);
	}
	const formats = Object.freeze([
		...new Set(frozen.map((descriptor) => descriptor.format)),
	].sort()) as readonly CapabilityFormat[];

	const emptyCapabilities = Object.freeze([]) as readonly CapabilityDescriptor[];
	const registry: CapabilityRegistry = {
		listCapabilities: (): readonly CapabilityDescriptor[] => frozen,
		listFormats: (): readonly CapabilityFormat[] => formats,
		getCapability: (
			format: CapabilityFormat,
			behaviorId: string
		): CapabilityDescriptor | undefined =>
			frozenKeys.has(descriptorKey(format, behaviorId))
				? frozen.find(
						(descriptor) =>
							descriptor.format === format && descriptor.behaviorId === behaviorId
					)
				: undefined,
		getCapabilitiesByFormat: (format: CapabilityFormat): readonly CapabilityDescriptor[] =>
			byFormat.get(format) ?? emptyCapabilities,
		getCapabilitiesByBehavior: (behaviorId: string): readonly CapabilityDescriptor[] =>
			byBehavior.get(behaviorId) ?? emptyCapabilities,
	};
	Object.freeze(registry);
	return { ok: true, registry };
}

/**
 * Throwing convenience wrapper for callers that prefer exceptions over the
 * `Result` shape (e.g. build-time Story B matrix registration): validates
 * and returns the registry, or throws a `RangeError` carrying every issue
 * code and message in deterministic order.
 */
export function assertValidCapabilities(
	descriptors: readonly CapabilityDescriptor[],
	options: CapabilityRegistryOptions
): CapabilityRegistry {
	const result = createCapabilityRegistry(descriptors, options);
	if (!result.ok) {
		const rendered = result.issues
			.map((issue) => `[${issue.code}] ${issue.message}`)
			.join('\n');
		throw new RangeError(`capability registry validation failed:\n${rendered}`);
	}
	return result.registry;
}
