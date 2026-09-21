/**
 * RFC-5201 Story C — run-time export loss summary (pure data).
 *
 * Summarizes what one export call actually lost: given the capability
 * registry, one capability format and the export result's capability
 * entries / degradation entries (RFC-5101 Story A contract shapes), it
 * returns only the behaviors that were actually rendered below `exact`,
 * each with the triggering kind, the registered behavior id, the level,
 * the applied fallback strategy, the registered loss details and the
 * occurrence count.
 *
 * Fail-closed: an unknown format, an unknown profile kind, an unknown
 * capability level, `capabilityEntries` that is not an array, a present
 * `degradations` field that is not an array, duplicate entries, non-integer
 * or negative counts, a kind with no registered descriptor, an entry level
 * that contradicts the registered descriptor, a degradation entry that
 * contradicts the descriptor's declared fallback strategy, a degraded
 * capability entry without a matching degradation entry, a degradation
 * count that differs from the capability count, or a degradation attached
 * to an `exact` capability aborts the summary with a stable issue code and
 * produces no partial summary. `exact` entries never appear in the loss
 * list.
 *
 * Module constraints (mirrors `types.ts`): DOM-free, filesystem-free,
 * host-global-free; runtime imports only from sibling modules inside
 * `exporters` (`./formats`, `./registry`, `../contracts` — the closed-set
 * mirrors). Profile types are referenced type-only, matching the module
 * boundary gate.
 */

import { PROFILE_NODE_KINDS, CAPABILITY_LEVELS } from '../contracts';
import type { ExportCapabilityEntry, ExportDegradation } from '../contracts';
import type { ProfileNodeKind } from '../../profile/nodes';
import type { BehaviorFallbackStrategy } from '../../profile/behaviors/types';
import { isCapabilityFormat } from './formats';
import type { CapabilityFormat } from './formats';
import type { CapabilityRegistry } from './registry';

/** Stable issue codes for loss-summary validation failures. */
export type LossSummaryIssueCode =
	| 'unknown-format'
	| 'empty-format-matrix'
	| 'unknown-kind'
	| 'unknown-level'
	| 'unknown-degradation-strategy'
	| 'duplicate-kind'
	| 'duplicate-degradation'
	| 'invalid-count'
	| 'invalid-capability-entries'
	| 'invalid-degradations'
	| 'missing-descriptor'
	| 'ambiguous-descriptor'
	| 'level-mismatch'
	| 'degradation-mismatch';

/** One deterministic loss-summary validation issue. */
export interface LossSummaryIssue {
	readonly code: LossSummaryIssueCode;
	readonly message: string;
}

/** One actually-triggered loss: a degraded capability, enriched by its descriptor. */
export interface LossSummaryItem {
	/** Profile kind that triggered the loss. */
	readonly kind: ProfileNodeKind;
	/** Registered behavior id the loss claim comes from. */
	readonly behaviorId: string;
	/** Always `approximate` or `unsupported`; `exact` never appears here. */
	readonly level: 'approximate' | 'unsupported';
	/** The declared fallback strategy that was applied. */
	readonly fallbackStrategy: BehaviorFallbackStrategy;
	/** Registered loss details for the behavior in this format. */
	readonly lossDetails: readonly string[];
	/** Occurrence count of the kind in the exported profile. */
	readonly count: number;
}

/** Successful loss summary: sorted by (behaviorId, level); may be empty. */
export interface LossSummary {
	readonly items: readonly LossSummaryItem[];
}

export type LossSummaryResult =
	| { readonly ok: true; readonly summary: LossSummary }
	| { readonly ok: false; readonly issues: readonly LossSummaryIssue[] };

/** Input for {@link summarizeExportLoss}. */
export interface LossSummaryInput {
	/** The capability registry the claims come from (Story B built-in matrix). */
	readonly registry: CapabilityRegistry;
	/** Format of the export result that produced the entries. */
	readonly format: CapabilityFormat;
	/** Capability entries attached to the export result. */
	readonly capabilityEntries: readonly ExportCapabilityEntry[];
	/** Degradation entries attached to a lossy export result (optional). */
	readonly degradations?: readonly ExportDegradation[];
}

function isProfileNodeKindValue(value: unknown): value is ProfileNodeKind {
	if (typeof value !== 'string') return false;
	for (const kind of PROFILE_NODE_KINDS) {
		if (kind === value) return true;
	}
	return false;
}

function isCapabilityLevelValue(value: unknown): value is 'exact' | 'approximate' | 'unsupported' {
	if (typeof value !== 'string') return false;
	for (const level of CAPABILITY_LEVELS) {
		if (level === value) return true;
	}
	return false;
}

function isFallbackStrategyValue(value: unknown): value is BehaviorFallbackStrategy {
	if (typeof value !== 'string') return false;
	for (const strategy of ['plain-text', 'html-passthrough', 'omit'] as const) {
		if (strategy === value) return true;
	}
	return false;
}

/** Extract the Profile kind (middle segment) from a behavior id. */
function kindOfBehaviorId(behaviorId: string): string | undefined {
	const segments = behaviorId.split('.');
	const kind = segments[1];
	return segments.length === 3 && kind !== undefined && kind.length > 0 ? kind : undefined;
}

/**
 * Resolve the descriptor that carries a kind's claim for one format.
 * Deterministic preference: the `behavior.<kind>.default` entry when it
 * exists, otherwise the lexicographically smallest behavior id of the
 * kind. Fails closed when no descriptor matches, or when candidates of one
 * kind disagree on level/fallback/loss (ambiguous hand-registered data).
 */
function resolveDescriptorForKind(
	registry: CapabilityRegistry,
	format: CapabilityFormat,
	kind: ProfileNodeKind,
	issues: LossSummaryIssue[]
): CapabilityDescriptorLike | undefined {
	const candidates = registry
		.getCapabilitiesByFormat(format)
		.filter((descriptor) => kindOfBehaviorId(descriptor.behaviorId) === kind)
		.sort((a, b) => (a.behaviorId < b.behaviorId ? -1 : 1));
	if (candidates.length === 0) {
		issues.push({
			code: 'missing-descriptor',
			message: `No capability descriptor is registered for kind '${kind}' in format '${format}'.`,
		});
		return undefined;
	}
	const defaultCandidate = candidates.find((descriptor) => descriptor.behaviorId === `behavior.${kind}.default`);
	const chosen = defaultCandidate ?? candidates[0];
	if (defaultCandidate === undefined && candidates.length > 1) {
		issues.push({
			code: 'ambiguous-descriptor',
			message: `Kind '${kind}' has multiple non-default descriptors in format '${format}'; the claim source is ambiguous.`,
		});
		return undefined;
	}
	return chosen;
}

/** The descriptor fields the summary consumes (structural subset). */
interface CapabilityDescriptorLike {
	readonly behaviorId: string;
	readonly level: 'exact' | 'approximate' | 'unsupported';
	readonly fallback: { readonly strategy: BehaviorFallbackStrategy };
	readonly lossDetails: readonly string[];
}

/**
 * Summarize the actual losses of one export result. Pure, fail-closed:
 * any inconsistent input yields `ok: false` with the full deterministic
 * issue list and no summary; consistent input yields frozen items sorted
 * by (behaviorId, level) with `exact` kinds excluded.
 */
export function summarizeExportLoss(input: LossSummaryInput): LossSummaryResult {
	const issues: LossSummaryIssue[] = [];
	const format: unknown = input?.format;
	if (!isCapabilityFormat(format)) {
		return {
			ok: false,
			issues: Object.freeze([
				{
					code: 'unknown-format',
					message: `Loss summary requested for unknown capability format '${String(format)}'.`,
				},
			]),
		};
	}
	const registry = input.registry;
	const formatDescriptors = registry.getCapabilitiesByFormat(format);
	if (formatDescriptors.length === 0) {
		return {
			ok: false,
			issues: Object.freeze([
				{
					code: 'empty-format-matrix',
					message: `The capability registry has no descriptors for format '${format}'.`,
				},
			]),
		};
	}

	const capabilityEntriesInput: unknown = input?.capabilityEntries;
	if (!Array.isArray(capabilityEntriesInput)) {
		return {
			ok: false,
			issues: Object.freeze([
				{
					code: 'invalid-capability-entries',
					message: `Loss summary input has invalid capabilityEntries: expected an array, got '${String(capabilityEntriesInput)}'.`,
				},
			]),
		};
	}
	const entries = capabilityEntriesInput;
	const seenKinds = new Set<string>();
	const items: LossSummaryItem[] = [];
	const degradedStrategies = new Map<string, BehaviorFallbackStrategy>();
	const degradedCounts = new Map<string, number>();
	const degradationCountsByKind = new Map<string, number>();

	for (const entry of entries) {
		if (!isProfileNodeKindValue(entry?.kind)) {
			issues.push({
				code: 'unknown-kind',
				message: `Capability entry declares unknown profile kind '${String(entry?.kind)}'.`,
			});
			continue;
		}
		const kind = entry.kind;
		if (seenKinds.has(kind)) {
			issues.push({
				code: 'duplicate-kind',
				message: `Capability entries contain a duplicate entry for kind '${kind}'.`,
			});
			continue;
		}
		seenKinds.add(kind);
		if (!isCapabilityLevelValue(entry.level)) {
			issues.push({
				code: 'unknown-level',
				message: `Capability entry for kind '${kind}' declares unknown level '${String(entry.level)}'.`,
			});
			continue;
		}
		if (!Number.isInteger(entry.count) || entry.count < 0) {
			issues.push({
				code: 'invalid-count',
				message: `Capability entry for kind '${kind}' declares a non-integer or negative count '${String(entry.count)}'.`,
			});
			continue;
		}
		const descriptor = resolveDescriptorForKind(registry, format, kind, issues);
		if (descriptor === undefined) {
			continue;
		}
		if (descriptor.level !== entry.level) {
			issues.push({
				code: 'level-mismatch',
				message: `Capability entry for kind '${kind}' claims level '${entry.level}' but the registered descriptor '${descriptor.behaviorId}' declares '${descriptor.level}'.`,
			});
			continue;
		}
		if (entry.level === 'exact') {
			continue; // exact never appears in the loss list
		}
		degradedStrategies.set(kind, descriptor.fallback.strategy);
		degradedCounts.set(kind, entry.count);
		items.push(
			Object.freeze({
				kind,
				behaviorId: descriptor.behaviorId,
				level: entry.level,
				fallbackStrategy: descriptor.fallback.strategy,
				lossDetails: Object.freeze([...descriptor.lossDetails]),
				count: entry.count,
			})
		);
	}

	const degradationsInput: unknown = input?.degradations;
	if (degradationsInput !== undefined && !Array.isArray(degradationsInput)) {
		return {
			ok: false,
			issues: Object.freeze([
					{
					code: 'invalid-degradations',
					message: `Loss summary input has invalid degradations: expected an array, got '${String(degradationsInput)}'.`,
				},
			]),
		};
	}
	const degradations = degradationsInput ?? [];
	const seenDegradations = new Set<string>();
	for (const degradation of degradations) {
		if (!isProfileNodeKindValue(degradation?.kind)) {
			issues.push({
				code: 'unknown-kind',
				message: `Degradation entry declares unknown profile kind '${String(degradation?.kind)}'.`,
			});
			continue;
		}
		const kind = degradation.kind;
		if (!isFallbackStrategyValue(degradation.strategy)) {
			issues.push({
				code: 'unknown-degradation-strategy',
				message: `Degradation entry for kind '${kind}' declares unknown fallback strategy '${String(degradation.strategy)}'.`,
			});
			continue;
		}
		const key = `${kind}\u0000${degradation.strategy}`;
		if (seenDegradations.has(key)) {
			issues.push({
				code: 'duplicate-degradation',
				message: `Degradation entries contain a duplicate for kind '${kind}' with strategy '${degradation.strategy}'.`,
			});
			continue;
		}
		seenDegradations.add(key);
		degradationCountsByKind.set(kind, (degradationCountsByKind.get(kind) ?? 0) + degradation.count);
		if (!Number.isInteger(degradation.count) || degradation.count < 0) {
			issues.push({
				code: 'invalid-count',
				message: `Degradation entry for kind '${kind}' declares a non-integer or negative count '${String(degradation.count)}'.`,
			});
			continue;
		}
		const declaredStrategy = degradedStrategies.get(kind);
		if (declaredStrategy === undefined) {
			issues.push({
				code: 'degradation-mismatch',
				message: `Degradation entry for kind '${kind}' has no matching approximate/unsupported capability entry.`,
			});
			continue;
		}
		if (declaredStrategy !== degradation.strategy) {
			issues.push({
				code: 'degradation-mismatch',
				message: `Degradation entry for kind '${kind}' declares strategy '${degradation.strategy}' but the registered descriptor applies '${declaredStrategy}'.`,
			});
		}
	}

	// Every degraded capability entry must carry a matching degradation with
	// the same occurrence count; `exact` entries must never carry a
	// degradation (a degradation referencing an exact-only kind already
	// fails above because `degradedStrategies` lacks the kind).
	for (const [kind, capabilityCount] of degradedCounts) {
		const degradationCount = degradationCountsByKind.get(kind);
		if (degradationCount === undefined) {
			issues.push({
				code: 'degradation-mismatch',
				message: `Degraded capability entry for kind '${kind}' has no matching degradation entry.`,
			});
			continue;
		}
		if (degradationCount !== capabilityCount) {
			issues.push({
				code: 'degradation-mismatch',
				message: `Degradation count '${degradationCount}' for kind '${kind}' does not match the capability entry count '${capabilityCount}'.`,
			});
		}
	}
	for (const kind of degradationCountsByKind.keys()) {
		if (!degradedCounts.has(kind)) {
			issues.push({
				code: 'degradation-mismatch',
				message: `Degradation entry for kind '${kind}' has no matching degraded capability entry.`,
			});
		}
	}

	if (issues.length > 0) {
		return { ok: false, issues: Object.freeze(issues) };
	}

	items.sort((a, b) => {
		if (a.behaviorId !== b.behaviorId) return a.behaviorId < b.behaviorId ? -1 : 1;
		return a.level < b.level ? -1 : a.level > b.level ? 1 : 0;
	});
	return { ok: true, summary: Object.freeze({ items: Object.freeze(items) }) };
}
