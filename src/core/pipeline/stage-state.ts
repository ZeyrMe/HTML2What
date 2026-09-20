/**
 * Stage lifecycle state machine for the successor pipeline (RFC-2202 Story A).
 *
 * Pure state transitions for a single pipeline stage's execution lifecycle:
 * `pending -> running -> succeeded | skipped | failed`, with `failed` allowed
 * to re-enter `running` through a fresh attempt.
 *
 * Module constraints:
 * - Pure: no DOM, no clock, no logger, no host globals, and no imports beyond
 *   the shared `StageName` contract. Every function returns a new frozen
 *   state; the input state is never mutated.
 * - Closed vocabulary: stage statuses and attempt records only ever use the
 *   values declared here. Unknown statuses and malformed states are rejected
 *   with `StageTransitionError` rather than passed through.
 * - Attempt identifiers are caller-supplied, must be non-blank, and may never
 *   be reused within one stage's history, so each attempt is individually
 *   addressable in diagnostics.
 */

import type { StageName } from './contracts';

/** Closed vocabulary of stage lifecycle statuses. */
export type StageStatus = 'pending' | 'running' | 'succeeded' | 'skipped' | 'failed';

/** Terminal statuses a `running` stage may settle into. */
export type TerminalStageStatus = Extract<StageStatus, 'succeeded' | 'skipped' | 'failed'>;

/** One execution attempt of a stage. Immutable once created. */
export interface StageAttempt {
	readonly id: string;
	readonly status: StageStatus;
	/** Why the attempt settled into `skipped` or `failed`, when available. */
	readonly reason?: string;
}

/** Lifecycle state of a single pipeline stage. Immutable once created. */
export interface StageState {
	readonly stage: StageName;
	readonly status: StageStatus;
	/** Identifier of the current (latest) attempt, or `null` before the first start. */
	readonly attemptId: string | null;
	readonly attempts: readonly StageAttempt[];
}

/** Thrown when a stage lifecycle transition is illegal or its input is malformed. */
export class StageTransitionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'StageTransitionError';
	}
}

const STAGE_STATUSES: ReadonlySet<string> = new Set<string>([
	'pending',
	'running',
	'succeeded',
	'skipped',
	'failed'
]);

const TERMINAL_STATUSES: ReadonlySet<string> = new Set<string>([
	'succeeded',
	'skipped',
	'failed'
]);

function isNonBlank(value: string): boolean {
	return value.trim().length > 0;
}

function assertWellFormedState(state: StageState, operation: string): void {
	if (!STAGE_STATUSES.has(state.status)) {
		throw new StageTransitionError(
			`${operation}: unknown status '${String(state.status)}' for stage '${state.stage}'`
		);
	}
	for (const attempt of state.attempts) {
		if (!STAGE_STATUSES.has(attempt.status)) {
			throw new StageTransitionError(
				`${operation}: unknown status '${String(attempt.status)}' on attempt '${attempt.id}'`
			);
		}
	}
}

function assertFreshAttemptId(state: StageState, attemptId: string, operation: string): void {
	if (typeof attemptId !== 'string' || !isNonBlank(attemptId)) {
		throw new StageTransitionError(`${operation}: attempt id must be a non-blank string`);
	}
	if (state.attempts.some((attempt) => attempt.id === attemptId)) {
		throw new StageTransitionError(
			`${operation}: attempt id '${attemptId}' was already used by stage '${state.stage}'`
		);
	}
}

function freezeAttempt(attempt: StageAttempt): StageAttempt {
	return Object.isFrozen(attempt) ? attempt : Object.freeze(attempt);
}

function buildState(
	stage: StageName,
	status: StageStatus,
	attemptId: string | null,
	attempts: readonly StageAttempt[]
): StageState {
	const state: StageState = {
		stage,
		status,
		attemptId,
		attempts: Object.freeze([...attempts].map(freezeAttempt))
	};
	return Object.freeze(state);
}

/** Create the initial `pending` state for a stage with no attempts yet. */
export function createStageState(stage: StageName): StageState {
	return buildState(stage, 'pending', null, []);
}

/** Transition `pending -> running`, appending a fresh `running` attempt. */
export function startStage(state: StageState, attemptId: string): StageState {
	assertWellFormedState(state, 'startStage');
	if (state.status !== 'pending') {
		throw new StageTransitionError(
			`startStage: stage '${state.stage}' is '${state.status}'; only 'pending' can transition to 'running'`
		);
	}
	assertFreshAttemptId(state, attemptId, 'startStage');
	return buildState(state.stage, 'running', attemptId, [
		...state.attempts,
		{ id: attemptId, status: 'running' }
	]);
}

/**
 * Transition `running` to a terminal status, updating the current attempt.
 *
 * `reason` is optional; blank reasons are omitted from the attempt record.
 * `attemptId` defaults to the current attempt; an explicit value must match it.
 */
export function completeStage(
	state: StageState,
	status: TerminalStageStatus,
	reason?: string,
	attemptId?: string
): StageState {
	assertWellFormedState(state, 'completeStage');
	if (!TERMINAL_STATUSES.has(status)) {
		throw new StageTransitionError(
			`completeStage: unknown terminal status '${String(status)}'`
		);
	}
	if (state.status !== 'running') {
		throw new StageTransitionError(
			`completeStage: stage '${state.stage}' is '${state.status}'; only 'running' can transition to '${String(status)}'`
		);
	}
	const currentAttemptId = state.attemptId;
	if (currentAttemptId === null) {
		throw new StageTransitionError(
			`completeStage: stage '${state.stage}' is 'running' but has no current attempt id`
		);
	}
	if (attemptId !== undefined && attemptId !== currentAttemptId) {
		throw new StageTransitionError(
			`completeStage: attempt id '${attemptId}' does not match the current attempt '${currentAttemptId}'`
		);
	}
	const currentIndex = state.attempts.findIndex((attempt) => attempt.id === currentAttemptId);
	if (currentIndex < 0) {
		throw new StageTransitionError(
			`completeStage: current attempt '${currentAttemptId}' not found in stage '${state.stage}' history`
		);
	}
	const settled: StageAttempt = {
		id: currentAttemptId,
		status,
		...(typeof reason === 'string' && isNonBlank(reason) ? { reason } : {})
	};
	const attempts = state.attempts.map((attempt) => (attempt.id === currentAttemptId ? settled : attempt));
	return buildState(state.stage, status, currentAttemptId, attempts);
}

/** Transition `failed -> running` with a fresh attempt id, preserving the failed history. */
export function retryStage(state: StageState, attemptId: string): StageState {
	assertWellFormedState(state, 'retryStage');
	if (state.status !== 'failed') {
		throw new StageTransitionError(
			`retryStage: stage '${state.stage}' is '${state.status}'; only 'failed' can transition to 'running'`
		);
	}
	assertFreshAttemptId(state, attemptId, 'retryStage');
	return buildState(state.stage, 'running', attemptId, [
		...state.attempts,
		{ id: attemptId, status: 'running' }
	]);
}
