/**
 * RFC-4102 Story C — source load orchestrator: attempt, completeness
 * fallback, and cancellation.
 *
 * Consumes the deterministic `SourceSelectionPlan` produced by the Story B
 * selector and attempts each candidate adapter in plan order:
 *
 * 1. The caller's `AbortSignal` is polled before *every* attempt and is
 *    handed to the adapter inside its load input, so adapters can cancel
 *    in-flight work cooperatively. Once aborted, no further adapter runs
 *    and the run settles as `'aborted'`.
 * 2. An adapter resolves to a validated five-way `SourceLoadOutcome`
 *    (Story A union). Only `'success'` — content that already passed the
 *    adapter's completeness checks — terminates the loop. Every other
 *    status (`not-applicable`, `unauthorized`, `incomplete`, `failed`),
 *    plus adapters that throw or return malformed outcomes, records one
 *    typed attempt diagnostic and falls back to the next candidate.
 * 3. The DOM adapter (`defuddle.dom`) is pinned last by the selector, so
 *    every non-success path terminates in the local DOM fallback. A run
 *    where even the DOM adapter fails settles as `'exhausted'`.
 * 4. Fallback happens entirely *before* the downstream pipeline: this
 *    orchestrator returns exactly one `SourceDocument` and never invokes
 *    `recover -> filter -> normalize -> export`, so a fallback can never
 *    duplicate later pipeline stages. A pure-DOM environment (probe
 *    without network/credentials capabilities) yields a one-candidate
 *    plan whose single DOM load either succeeds or settles `'exhausted'`.
 *
 * Module constraints (same family as `selection/contracts.ts` /
 * `selection/selector.ts`):
 * - DOM-free and transport-free: no host globals, no concrete
 *   linkedom/JSDOM/browser classes, no fetch. All expensive work is reached
 *   only through the registered adapters' injected `load` ports.
 * - Total: never throws on user-shaped input; input validation failures
 *   are structured `SourceSelectionError` results (`'invalid-input'`).
 * - Closed schemas: undeclared orchestrator-input fields are rejected.
 * - All emitted plain-data values are deep-frozen.
 */

import {
	createSourceLoadOutcome,
	MAX_MATCH_EXPLANATION_LENGTH,
	type SourceLoadOutcome,
	type SourceLoadStatus,
	type SourceProbe,
	type SourceSelectionError,
	type SourceSelectionResult,
} from './contracts';
import {
	selectSourceAdapters,
	type SourceAdapterRegistration,
	type SourceSelectionPlan,
} from './selector';
import type { SourceDocument } from '../contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** Maximum attempts recorded per orchestration (mirrors the selector cap). */
export const MAX_SOURCE_LOAD_ATTEMPTS = 32;

/** The pinned DOM fallback adapter id (kept local — see selector.ts). */
const DOM_ADAPTER_ID = 'defuddle.dom';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * The orchestrator input. Mirrors `SourceSelectorInput` so selection and
 * load share one closed schema, plus the caller's `AbortSignal`.
 */
export interface SourceLoadOrchestratorInput {
	readonly adapters: readonly SourceAdapterRegistration[];
	readonly probe: SourceProbe;
	readonly disabledAdapterIds?: readonly string[];
	/** Polled before every attempt; also handed to each adapter's `load`. */
	readonly signal?: AbortSignal;
}

const INPUT_FIELDS = new Set<string>(['adapters', 'probe', 'disabledAdapterIds', 'signal']);

// ---------------------------------------------------------------------------
// Attempt diagnostics
// ---------------------------------------------------------------------------

/**
 * Closed attempt-status set: the five Story A load statuses plus
 * `'load-error'` for adapters that threw or returned a malformed outcome.
 */
export type SourceLoadAttemptStatus = SourceLoadStatus | 'load-error';

/** One typed, immutable record of a single adapter attempt. */
export interface SourceLoadAttempt {
	readonly adapterId: string;
	/** Position in the deterministic try order (plan rank). */
	readonly rank: number;
	readonly status: SourceLoadAttemptStatus;
	/** Bounded human-readable detail: outcome reason, error message, etc. */
	readonly detail: string;
	/** Whether the orchestrator fell back to a later candidate afterwards. */
	readonly fellBack: boolean;
}

// ---------------------------------------------------------------------------
// Result union
// ---------------------------------------------------------------------------

/** Content loaded and passed completeness checks. */
export interface SourceLoadSuccess {
	readonly status: 'success';
	/** The one and only source document handed to the downstream pipeline. */
	readonly document: SourceDocument;
	/** Adapter that produced the document. */
	readonly adapterId: string;
	/** Whether the winning adapter was the pinned DOM fallback. */
	readonly viaDomFallback: boolean;
	readonly attempts: readonly SourceLoadAttempt[];
	readonly selection: SourceSelectionPlan;
}

/** The caller aborted before an attempt could run. No adapter produced content. */
export interface SourceLoadAborted {
	readonly status: 'aborted';
	readonly reason: string;
	readonly attempts: readonly SourceLoadAttempt[];
	readonly selection: SourceSelectionPlan;
}

/** Every candidate — including the DOM fallback — failed or was unusable. */
export interface SourceLoadExhausted {
	readonly status: 'exhausted';
	readonly attempts: readonly SourceLoadAttempt[];
	readonly selection: SourceSelectionPlan;
	/** Bounded summary of the final (DOM) attempt's failure. */
	readonly detail: string;
}

/** Orchestrator input failed closed-schema validation; nothing ran. */
export interface SourceLoadInvalidInput {
	readonly status: 'invalid-input';
	readonly error: SourceSelectionError;
}

export type SourceLoadOrchestration =
	| SourceLoadSuccess
	| SourceLoadAborted
	| SourceLoadExhausted
	| SourceLoadInvalidInput;

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

/**
 * Run the source load phase: select candidates deterministically (Story B),
 * attempt each in order with completeness fallback to the pinned DOM
 * adapter, and propagate the caller's `AbortSignal`.
 *
 * Total and async: never throws on user-shaped input — malformed input
 * settles as `'invalid-input'` with a structured `SourceSelectionError`;
 * adapter throws and malformed outcomes become `'load-error'` attempts and
 * trigger fallback. Only `'success'` yields a `SourceDocument`; the
 * downstream pipeline stages are invoked exactly once by the caller with
 * that single document, so fallback never re-runs a later stage.
 */
export async function loadSourceDocument(
	input: unknown,
): Promise<SourceLoadOrchestration> {
	const validated = validateOrchestratorInput(input);
	if (!validated.ok) {
		return Object.freeze({ status: 'invalid-input' as const, error: validated.error });
	}
	const { adapters, probe, disabledAdapterIds, signal } = validated.value;

	const planResult = selectSourceAdapters({
		adapters: adapters as unknown[],
		probe,
		...(disabledAdapterIds !== undefined ? { disabledAdapterIds } : {}),
	});
	if (!planResult.ok) {
		return Object.freeze({ status: 'invalid-input' as const, error: planResult.error });
	}
	const plan = planResult.value;

	const registrations = new Map<string, SourceAdapterRegistration>();
	for (const adapter of adapters) registrations.set(adapter.id, adapter);

	const attempts: SourceLoadAttempt[] = [];
	for (const candidate of plan.candidates) {
		if (signal?.aborted) {
			return Object.freeze({
				status: 'aborted',
				reason: sanitize(`aborted before adapter '${candidate.adapterId}' could load`),
				attempts: freezeAttempts(attempts),
				selection: plan,
			});
		}

		const registration = registrations.get(candidate.adapterId);
		if (registration === undefined) {
			// Unreachable: every candidate comes from the same registration set.
			return Object.freeze({
				status: 'exhausted',
				attempts: freezeAttempts(attempts),
				selection: plan,
				detail: sanitize(
					`internal error: candidate '${candidate.adapterId}' has no registration`,
				),
			});
		}

		const outcome = await runAdapterLoad(registration, probe, signal);
		if (signal?.aborted) {
			attempts.push(freezeAttempt(candidate.adapterId, candidate.rank, outcome, true));
			return Object.freeze({
				status: 'aborted',
				reason: sanitize(`aborted while adapter '${candidate.adapterId}' was loading`),
				attempts: freezeAttempts(attempts),
				selection: plan,
			});
		}
		attempts.push(freezeAttempt(candidate.adapterId, candidate.rank, outcome));

		if (outcome.status === 'success') {
			return Object.freeze({
				status: 'success',
				document: outcome.document,
				adapterId: candidate.adapterId,
				viaDomFallback: candidate.adapterId === DOM_ADAPTER_ID,
				attempts: freezeAttempts(attempts),
				selection: plan,
			});
		}
	}

	const last = attempts[attempts.length - 1];
	return Object.freeze({
		status: 'exhausted',
		attempts: freezeAttempts(attempts),
		selection: plan,
		detail:
			last !== undefined
				? sanitize(
						`all ${plan.candidates.length} candidate(s) failed; final attempt '${last.adapterId}' settled '${last.status}': ${last.detail}`,
					)
				: sanitize('no candidates were produced by selection'),
	});
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Invoke one adapter's `load` with `{ probe, signal, adapterId }` and reduce
 * every failure mode — throw, rejection, or a malformed outcome — to a
 * structured `'load-error'`-status attempt payload. Never rethrows.
 */
async function runAdapterLoad(
	registration: SourceAdapterRegistration,
	probe: SourceProbe,
	signal: AbortSignal | undefined,
): Promise<SourceLoadOutcome | { readonly status: 'load-error'; readonly detail: string }> {
	let rawOutcome: unknown;
	try {
		rawOutcome = await registration.load({ probe, signal, adapterId: registration.id });
	} catch (thrown) {
		return { status: 'load-error', detail: describeThrown(thrown, registration.id) };
	}
	const validated = createSourceLoadOutcome(rawOutcome);
	if (!validated.ok) {
		return {
			status: 'load-error',
			detail: sanitize(
				`adapter '${registration.id}' returned an invalid load outcome: '${validated.error.code}'`,
			),
		};
	}
	return validated.value;
}

/** Freeze one attempt record from an adapter outcome. */
function freezeAttempt(
	adapterId: string,
	rank: number,
	outcome: SourceLoadOutcome | { readonly status: 'load-error'; readonly detail: string },
	forcedFallback = false,
): SourceLoadAttempt {
	if (outcome.status === 'load-error') {
		return Object.freeze({
			adapterId,
			rank,
			status: 'load-error' as const,
			detail: outcome.detail,
			fellBack: true,
		});
	}
	switch (outcome.status) {
		case 'success':
			return Object.freeze({
				adapterId,
				rank,
			status: 'success' as const,
				detail: sanitize(`loaded from ${outcome.document.source.kind} source`),
				fellBack: forcedFallback,
			});
		case 'incomplete':
			return Object.freeze({
				adapterId,
				rank,
				status: 'incomplete' as const,
				detail: sanitize(
					`${outcome.reason} (missing: ${outcome.missingReasons.join(', ')})`,
				),
				fellBack: true,
			});
		case 'failed':
			return Object.freeze({
				adapterId,
				rank,
				status: 'failed' as const,
				detail: sanitize(`[${outcome.error.code}] ${outcome.error.message}`),
				fellBack: true,
			});
		case 'not-applicable':
		case 'unauthorized':
			return Object.freeze({
				adapterId,
				rank,
				status: outcome.status,
				detail: sanitize(outcome.reason),
				fellBack: true,
			});
	}
}

function describeThrown(thrown: unknown, adapterId: string): string {
	const message =
		thrown instanceof Error ? thrown.message : 'adapter load threw a non-error value';
	return sanitize(`adapter '${adapterId}' load threw: ${message}`);
}

function freezeAttempts(attempts: SourceLoadAttempt[]): readonly SourceLoadAttempt[] {
	return Object.freeze(attempts.slice());
}

function sanitize(value: string): string {
	return value.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, MAX_MATCH_EXPLANATION_LENGTH);
}

/** Closed-schema validation of the orchestrator input (selector re-validates). */
function validateOrchestratorInput(
	input: unknown,
): SourceSelectionResult<{
	adapters: readonly SourceAdapterRegistration[];
	probe: SourceProbe;
	disabledAdapterIds: readonly string[] | undefined;
	signal: AbortSignal | undefined;
}> {
	if (!isRecord(input)) {
		return invalid('not-an-object', 'source load orchestrator input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!INPUT_FIELDS.has(key)) {
			return invalid('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	if (!Array.isArray(input['adapters'])) {
		return invalid('wrong-type', 'adapters must be an array', 'adapters');
	}
	for (const raw of input['adapters']) {
		if (!isRecord(raw) || typeof raw['id'] !== 'string' || typeof raw['load'] !== 'function') {
			return invalid(
				'wrong-type',
				'adapters entries must be selector-compatible adapter registrations',
				'adapters',
			);
		}
	}

	const disabled = input['disabledAdapterIds'];
	if (disabled !== undefined && !Array.isArray(disabled)) {
		return invalid('wrong-type', 'disabledAdapterIds must be an array', 'disabledAdapterIds');
	}

	const signal = input['signal'];
	if (signal !== undefined) {
		try {
			if (
				typeof signal !== 'object' ||
				signal === null ||
				typeof (signal as { readonly aborted?: unknown }).aborted !== 'boolean'
			) {
				return invalid('wrong-type', 'signal must be an AbortSignal', 'signal');
			}
		} catch {
			return invalid('wrong-type', 'signal must be an AbortSignal', 'signal');
		}
	}

	return {
		ok: true,
		value: {
			adapters: input['adapters'] as readonly SourceAdapterRegistration[],
			probe: input['probe'] as SourceProbe,
			disabledAdapterIds: disabled as readonly string[] | undefined,
			signal: signal as AbortSignal | undefined,
		},
	};
}

function invalid(
	code: SourceSelectionError['code'],
	message: string,
	field?: string,
): { ok: false; error: SourceSelectionError } {
	return {
		ok: false,
		error: Object.freeze({ code, message, ...(field !== undefined ? { field } : {}) }),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
