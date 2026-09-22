/**
 * RFC-5303 Story B — version change classifier.
 *
 * Maps declared change kinds onto required release bumps via an explicit
 * compatibility table. Unknown (future) kinds are never guessed as safe: they
 * classify as `major` with `releaseRequired` so the gate stays fail-closed.
 *
 * Module constraints: pure data + functions; DOM-free, no host globals.
 */

/** Declared change kinds understood by this engine build. */
export type DeclaredVersionChangeKind =
	| 'documentation'
	| 'type-only-addition'
	| 'profile-field-add-optional'
	| 'exporter-add'
	| 'profile-kind-remove'
	| 'profile-field-remove'
	| 'profile-kind-reinterpret'
	| 'default-output-change'
	| 'handler-params-required'
	| 'handler-abi-change';

/**
 * Change kind accepted at the boundary: declared kinds, plus future
 * (unknown) string kinds that the classifier fails closed on at runtime.
 */
export type VersionChangeKind = DeclaredVersionChangeKind | (string & {});

/** A single declared change entering the classifier. */
export interface VersionChange {
	readonly kind: VersionChangeKind;
	readonly detail: string;
}

/** Required release bump for a change. */
export type VersionImpact = 'patch' | 'minor' | 'major';

/** Classification of one change. */
export interface VersionChangeClassification {
	readonly impact: VersionImpact;
	readonly releaseRequired: boolean;
	readonly reason: string;
}

/** Aggregate classification of a change list. */
export interface VersionChangeSummary {
	readonly impact: VersionImpact;
	readonly release: VersionImpact;
	readonly releaseRequired: boolean;
	readonly reasons: readonly string[];
}

interface TableEntry {
	readonly impact: VersionImpact;
	readonly reason: string;
}

/**
 * The explicit compatibility table. Adding a kind here is a documented,
 * reviewed decision — never inferred at runtime.
 */
const COMPATIBILITY_TABLE: Readonly<Record<DeclaredVersionChangeKind, TableEntry>> =
	Object.freeze({
		documentation: { impact: 'patch', reason: 'documentation-only change' },
		'type-only-addition': {
			impact: 'patch',
			reason: 'TypeScript type-only addition',
		},
		'profile-field-add-optional': {
			impact: 'minor',
			reason: 'optional Profile field added',
		},
		'exporter-add': { impact: 'minor', reason: 'exporter added' },
		'profile-kind-remove': {
			impact: 'major',
			reason: 'Profile kind removed',
		},
		'profile-field-remove': {
			impact: 'major',
			reason: 'Profile field removed',
		},
		'profile-kind-reinterpret': {
			impact: 'major',
			reason: 'Profile kind semantics reinterpreted',
		},
		'default-output-change': {
			impact: 'major',
			reason: 'external default output changed',
		},
		'handler-params-required': {
			impact: 'major',
			reason: 'handler params became required',
		},
		'handler-abi-change': {
			impact: 'major',
			reason: 'handler ABI changed',
		},
	});

const IMPACT_RANK: Readonly<Record<VersionImpact, number>> = Object.freeze({
	patch: 0,
	minor: 1,
	major: 2,
});

function maxImpact(a: VersionImpact, b: VersionImpact): VersionImpact {
	return IMPACT_RANK[a] >= IMPACT_RANK[b] ? a : b;
}

const DECLARED_KINDS: readonly string[] = Object.keys(COMPATIBILITY_TABLE);

function isDeclaredVersionChangeKind(
	kind: VersionChangeKind,
): kind is DeclaredVersionChangeKind {
	return DECLARED_KINDS.includes(kind);
}

/**
 * Classify a single change. Unknown (future) kinds fail closed as `major`
 * with `releaseRequired: true`.
 */
export function classifyVersionChange(
	change: VersionChange,
): VersionChangeClassification {
	const entry = isDeclaredVersionChangeKind(change.kind)
		? COMPATIBILITY_TABLE[change.kind]
		: undefined;
	if (entry === undefined) {
		return Object.freeze({
			impact: 'major',
			releaseRequired: true,
			reason: `unknown change kind "${String(change.kind)}" treated as breaking`,
		});
	}
	return Object.freeze({
		impact: entry.impact,
		releaseRequired: entry.impact === 'major',
		reason: entry.reason,
	});
}

/**
 * Aggregate a change list: the highest required bump wins, and the reasons
 * collect every change's classification. An empty list classifies as
 * `patch`.
 */
export function classifyVersionChanges(
	changes: readonly VersionChange[],
): VersionChangeSummary {
	let impact: VersionImpact = 'patch';
	const reasons: string[] = [];
	for (const change of changes) {
		const classification = classifyVersionChange(change);
		impact = maxImpact(impact, classification.impact);
		reasons.push(classification.reason);
	}
	return Object.freeze({
		impact,
		release: impact,
		releaseRequired: impact === 'major',
		reasons: Object.freeze(reasons),
	});
}
