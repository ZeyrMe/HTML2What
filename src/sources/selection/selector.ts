/**
 * RFC-4102 Story B — deterministic source adapter selector.
 *
 * Given a validated `SourceProbe` (Story A) and a set of registered
 * `SourceAdapter`s (each with a declared priority), produce a stable,
 * fully-explained candidate order:
 *
 * 1. Every adapter's cheap `canHandle` probe is consulted. Non-applicable,
 *    disabled, requirement-missing, and invalid probes/matches are recorded
 *    as structured rejections — never silently dropped.
 * 2. Applicable adapters are sorted deterministically by:
 *    (a) `SourceMatch.specificity` descending,
 *    (b) adapter `priority` descending,
 *    (c) adapter id ascending (codepoint order).
 *    Ties on all three are impossible because adapter ids are unique.
 *    Import/registration order therefore never influences the result.
 * 3. The DOM adapter (`defuddle.dom`) is pinned as the *last* candidate —
 *    the unconditional local fallback — regardless of its own probe verdict.
 *
 * Module constraints (same family as `selection/contracts.ts`):
 * - DOM-free and transport-free: the selector reads only plain data plus
 *   the adapters' synchronous `canHandle`. It never calls `load`, never
 *   performs I/O, and touches no host globals or concrete DOM classes.
 * - Total: never throws on user-shaped input; all failures are structured
 *   `SourceSelectionError` results reusing the closed Story A error codes.
 * - Closed schemas: undeclared input fields are rejected.
 * - All emitted plain-data values are deep-frozen.
 */

import {
	createSourceMatch,
	createSourceProbe,
	isValidSourceAdapterId,
	MAX_SOURCE_ADAPTER_ID_LENGTH,
	MAX_MATCH_EXPLANATION_LENGTH,
	type SourceMatch,
	type SourceProbe,
	type SourceSelectionError,
	type SourceSelectionResult,
} from './contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** Maximum adapters the selector accepts. */
export const MAX_SOURCE_ADAPTERS = 32;

/** Inclusive bounds for a declared adapter priority. */
export const MIN_SOURCE_ADAPTER_PRIORITY = -1000;
export const MAX_SOURCE_ADAPTER_PRIORITY = 1000;

/** Maximum disabled adapter ids accepted per selection. */
export const MAX_DISABLED_ADAPTER_IDS = 32;

// ---------------------------------------------------------------------------
// Selection output
// ---------------------------------------------------------------------------

/**
 * Why an adapter appears in the candidate order.
 * - `'matched'`: passed the probe, requirements satisfied, sorted by
 *   specificity/priority/id.
 * - `'dom-fallback'`: the pinned DOM adapter, always last.
 */
export type SourceCandidateReason = 'matched' | 'dom-fallback';

/**
 * Why an adapter was rejected during selection. Each carries a stable,
 * bounded explanation consumed by diagnostics.
 * - `'disabled'`: listed in `disabledAdapterIds`.
 * - `'not-applicable'`: probe returned `applicable: false`.
 * - `'missing-requirements'`: the match requires capabilities the probe's
 *   host did not declare.
 * - `'probe-error'`: `canHandle` returned a structured validation error.
 * - `'match-error'`: `canHandle` returned a match that failed validation.
 */
export type SourceRejectionReason =
	| 'disabled'
	| 'not-applicable'
	| 'missing-requirements'
	| 'probe-error'
	| 'match-error';

/** One ordered candidate. Index 0 is tried first; the last entry is the DOM fallback. */
export interface SourceAdapterCandidate {
	readonly adapterId: string;
	/** Zero-based position in the deterministic try order. */
	readonly rank: number;
	readonly specificity: number;
	readonly priority: number;
	readonly requirements: readonly string[];
	readonly reason: SourceCandidateReason;
	/** Stable human-readable explanation, bounded to the shared match limit. */
	readonly explanation: string;
}

/** One rejected adapter with its stable reason and explanation. */
export interface SourceAdapterRejection {
	readonly adapterId: string;
	readonly reason: SourceRejectionReason;
	readonly explanation: string;
}

/**
 * The deterministic selection plan. `candidates` is the ordered try list
 * consumed by the Story C orchestrator; `rejections` explains every adapter
 * that did not make it, in stable adapter-id order.
 */
export interface SourceSelectionPlan {
	readonly candidates: readonly SourceAdapterCandidate[];
	readonly rejections: readonly SourceAdapterRejection[];
	/** Stable, deterministic explanation of the whole selection. */
	readonly explanation: string;
}

// ---------------------------------------------------------------------------
// Selector input
// ---------------------------------------------------------------------------

/**
 * One adapter registration for selection: the `SourceAdapter` contract
 * (Story A) plus a declared priority used to break specificity ties.
 * `load` is part of the contract but is never invoked here.
 */
export interface SourceAdapterRegistration {
	readonly id: string;
	readonly priority: number;
	readonly canHandle: (probe: SourceProbe) => SourceSelectionResult<SourceMatch>;
	readonly load: (input: unknown) => Promise<unknown>;
}

/** Selector input: adapters, probe, and optionally disabled adapter ids. */
export interface SourceSelectorInput {
	readonly adapters: readonly SourceAdapterRegistration[];
	readonly probe: SourceProbe;
	readonly disabledAdapterIds?: readonly string[];
}

const INPUT_FIELDS = new Set<string>(['adapters', 'probe', 'disabledAdapterIds']);
const REGISTRATION_FIELDS = new Set<string>(['id', 'priority', 'canHandle', 'load']);

// ---------------------------------------------------------------------------
// Selector
// ---------------------------------------------------------------------------

/**
 * Compute the deterministic adapter try order for a probe. Total and
 * synchronous: never calls `adapter.load`, never performs network work,
 * never touches the DOM. On success the frozen `SourceSelectionPlan` lists
 * candidates (DOM fallback pinned last) plus a stable explanation for every
 * rejected adapter.
 */
export function selectSourceAdapters(input: unknown): SourceSelectionResult<SourceSelectionPlan> {
	try {
		return selectSourceAdaptersUnchecked(input);
	} catch {
		return err('wrong-type', 'source adapter selection failed unexpectedly');
	}
}

function selectSourceAdaptersUnchecked(
	input: unknown,
): SourceSelectionResult<SourceSelectionPlan> {
	if (!isRecord(input)) {
		return err('not-an-object', 'source selector input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!INPUT_FIELDS.has(key)) {
			return err('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	const probeResult = createSourceProbe(input['probe']);
	if (!probeResult.ok) return probeResult;
	const probe = probeResult.value;

	const disabled = readDisabledIds(input['disabledAdapterIds']);
	if (!disabled.ok) return disabled;
	const disabledSet = new Set<string>(disabled.value);

	const rawAdapters = input['adapters'];
	if (!Array.isArray(rawAdapters)) {
		return err('wrong-type', 'adapters must be an array', 'adapters');
	}
	if (rawAdapters.length === 0) {
		return err('missing-required-field', 'adapters must not be empty', 'adapters');
	}
	if (rawAdapters.length > MAX_SOURCE_ADAPTERS) {
		return err('wrong-type', `adapters exceeds ${MAX_SOURCE_ADAPTERS} entries`, 'adapters');
	}

	const seenIds = new Set<string>();
	const rejections: SourceAdapterRejection[] = [];
	type Ranked = { id: string; priority: number; match: SourceMatch; isDom: boolean };
	const ranked: Ranked[] = [];

	for (const raw of rawAdapters) {
		const registration = readRegistration(raw);
		if (!registration.ok) return registration;
		const { id, priority, canHandle } = registration.value;
		if (seenIds.has(id)) {
			return err('invalid-adapter-id', `duplicate adapter id '${id}'`, 'adapters');
		}
		seenIds.add(id);

		// The DOM adapter is pinned as the unconditional local fallback and
		// never probes here: RFC-4102 mandates it always terminates the list.
		if (id === DOM_ADAPTER_ID) {
			const matchResult = createSourceMatch({
				applicable: true,
				specificity: 0,
				requirements: [],
				explanation: 'local DOM fallback; always available without network capabilities',
			});
			if (!matchResult.ok) return matchResult;
			ranked.push({ id, priority, match: matchResult.value, isDom: true });
			continue;
		}

		if (disabledSet.has(id)) {
			rejections.push(
				freezeRejection(id, 'disabled', 'adapter disabled by configuration'),
			);
			continue;
		}

		let rawMatchResult: unknown;
		try {
			rawMatchResult = canHandle(probe);
		} catch {
			rejections.push(
				freezeRejection(id, 'probe-error', 'probe threw instead of returning a result'),
			);
			continue;
		}
		if (!isSelectionResult(rawMatchResult)) {
			rejections.push(
				freezeRejection(id, 'match-error', 'probe returned a malformed selection result'),
			);
			continue;
		}
		const matchResult = rawMatchResult;
		if (!matchResult.ok) {
			rejections.push(
				freezeRejection(
					id,
					'probe-error',
					`probe returned error '${matchResult.error.code}'`,
				),
			);
			continue;
		}

		const validated = createSourceMatch(matchResult.value);
		if (!validated.ok) {
			rejections.push(
				freezeRejection(
					id,
					'match-error',
					`probe returned an invalid match: '${validated.error.code}'`,
				),
			);
			continue;
		}
		const match = validated.value;

		if (!match.applicable) {
			rejections.push(freezeRejection(id, 'not-applicable', match.explanation));
			continue;
		}

		const missing = match.requirements.filter((c) => !probe.capabilities.includes(c));
		if (missing.length > 0) {
			rejections.push(
				freezeRejection(
					id,
					'missing-requirements',
					`match requires unavailable capabilities: ${missing.join(', ')}`,
				),
			);
			continue;
		}

		ranked.push({ id, priority, match, isDom: false });
	}

	if (!seenIds.has(DOM_ADAPTER_ID)) {
		return err(
			'missing-required-field',
			`adapters must include the DOM fallback adapter '${DOM_ADAPTER_ID}'`,
			'adapters',
		);
	}

	// Deterministic order: specificity desc, priority desc, id asc. The DOM
	// adapter is removed from this comparison and re-appended last below.
	const sorted = ranked
		.filter((entry) => !entry.isDom)
		.sort(compareRanked);
	const domEntry = ranked.find((entry) => entry.isDom);
	if (domEntry === undefined) {
		// Unreachable: DOM registration is validated above.
		return err('missing-required-field', 'DOM fallback adapter missing', 'adapters');
	}
	sorted.push(domEntry);

	rejections.sort((a, b) => (a.adapterId < b.adapterId ? -1 : a.adapterId > b.adapterId ? 1 : 0));

	const candidates: SourceAdapterCandidate[] = sorted.map((entry, index) =>
		Object.freeze({
			adapterId: entry.id,
			rank: index,
			specificity: entry.match.specificity,
			priority: entry.priority,
			requirements: Object.freeze(entry.match.requirements.slice()),
			reason: entry.isDom ? ('dom-fallback' as const) : ('matched' as const),
			explanation: entry.isDom
				? `${DOM_ADAPTER_ID} pinned as local fallback (rank ${index})`
				: sanitize(
						`matched with specificity ${entry.match.specificity}, priority ${entry.priority}: ${entry.match.explanation}`,
					),
		}),
	);

	const explanation = sanitize(
		`selected ${candidates.length} candidate(s) for ${probe.url}: ` +
			candidates.map((c) => `${c.adapterId}@${c.rank}`).join(' > ') +
			(rejections.length > 0
				? `; rejected ${rejections.length}: ` +
					rejections.map((r) => `${r.adapterId}(${r.reason})`).join(', ')
				: ''),
	);

	return {
		ok: true,
		value: Object.freeze({
			candidates: Object.freeze(candidates),
			rejections: Object.freeze(rejections),
			explanation,
		}),
	};
}

function compareRanked(a: { id: string; priority: number; match: SourceMatch }, b: {
	id: string;
	priority: number;
	match: SourceMatch;
}): number {
	if (a.match.specificity !== b.match.specificity) {
		return b.match.specificity - a.match.specificity;
	}
	if (a.priority !== b.priority) return b.priority - a.priority;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** The pinned DOM fallback adapter id. Kept local to avoid importing adapter modules. */
const DOM_ADAPTER_ID = 'defuddle.dom';

function readRegistration(raw: unknown): SourceSelectionResult<{
	id: string;
	priority: number;
	canHandle: (probe: SourceProbe) => SourceSelectionResult<SourceMatch>;
}> {
	if (!isRecord(raw)) {
		return err('wrong-type', 'adapter registrations must be objects', 'adapters');
	}
	for (const key of Object.keys(raw)) {
		if (!REGISTRATION_FIELDS.has(key)) {
			return err('undeclared-field', `undeclared field '${key}' on adapter registration`, 'adapters');
		}
	}
	const id = raw['id'];
	if (typeof id !== 'string' || !isValidSourceAdapterId(id)) {
		return err(
			'invalid-adapter-id',
			`adapter id must be 1-${MAX_SOURCE_ADAPTER_ID_LENGTH} chars of [A-Za-z0-9_.-]`,
			'adapters',
		);
	}
	const priority = raw['priority'];
	if (
		typeof priority !== 'number' ||
		!Number.isInteger(priority) ||
		priority < MIN_SOURCE_ADAPTER_PRIORITY ||
		priority > MAX_SOURCE_ADAPTER_PRIORITY
	) {
		return err(
			'wrong-type',
			`adapter priority must be an integer in [${MIN_SOURCE_ADAPTER_PRIORITY}, ${MAX_SOURCE_ADAPTER_PRIORITY}]`,
			'adapters',
		);
	}
	const canHandle = raw['canHandle'] as unknown;
	if (typeof canHandle !== 'function') {
		return err('wrong-type', 'adapter canHandle must be a function', 'adapters');
	}
	const load = raw['load'] as unknown;
	if (typeof load !== 'function') {
		return err('wrong-type', 'adapter load must be a function', 'adapters');
	}
	return {
		ok: true,
		value: { id, priority, canHandle: canHandle as SourceAdapterRegistration['canHandle'] },
	};
}

function readDisabledIds(raw: unknown): SourceSelectionResult<string[]> {
	if (raw === undefined) return { ok: true, value: [] };
	if (!Array.isArray(raw)) {
		return err('wrong-type', 'disabledAdapterIds must be an array', 'disabledAdapterIds');
	}
	if (raw.length > MAX_DISABLED_ADAPTER_IDS) {
		return err(
			'wrong-type',
			`disabledAdapterIds exceeds ${MAX_DISABLED_ADAPTER_IDS} entries`,
			'disabledAdapterIds',
		);
	}
	const ids: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== 'string' || !isValidSourceAdapterId(entry)) {
			return err(
				'invalid-adapter-id',
				'disabledAdapterIds entries must be valid adapter ids',
				'disabledAdapterIds',
			);
		}
		if (ids.includes(entry)) {
			return err(
				'invalid-adapter-id',
				`duplicate adapter id '${entry}' in disabledAdapterIds`,
				'disabledAdapterIds',
			);
		}
		if (entry === DOM_ADAPTER_ID) {
			return err(
				'invalid-adapter-id',
				`the DOM fallback adapter '${DOM_ADAPTER_ID}' cannot be disabled`,
				'disabledAdapterIds',
			);
		}
		ids.push(entry);
	}
	return { ok: true, value: ids };
}

function freezeRejection(
	adapterId: string,
	reason: SourceRejectionReason,
	explanation: string,
): SourceAdapterRejection {
	return Object.freeze({
		adapterId,
		reason,
		explanation: sanitize(explanation),
	});
}

function sanitize(value: string): string {
	return value
		.replace(/[\u0000-\u001F\u007F]/g, ' ')
		.slice(0, MAX_MATCH_EXPLANATION_LENGTH);
}

function err(
	code: Parameters<typeof createError>[0],
	message: string,
	field?: string,
): { ok: false; error: SourceSelectionError } {
	return { ok: false, error: createError(code, message, field) };
}

function createError(
	code:
		| 'not-an-object'
		| 'undeclared-field'
		| 'missing-required-field'
		| 'wrong-type'
		| 'invalid-adapter-id',
	message: string,
	field?: string,
): SourceSelectionError {
	return Object.freeze({ code, message, ...(field !== undefined ? { field } : {}) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSelectionResult(
	value: unknown,
): value is
		| { readonly ok: true; readonly value: unknown }
		| { readonly ok: false; readonly error: SourceSelectionError } {
	if (!isRecord(value) || typeof value['ok'] !== 'boolean') return false;
	if (value['ok'] === true) return 'value' in value;
	const error = value['error'];
	return isRecord(error) && typeof error['code'] === 'string';
}
