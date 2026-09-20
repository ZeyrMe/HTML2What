/**
 * Fixed five-stage orchestrator for the successor pipeline (RFC-2202 Story B).
 *
 * Pure orchestration core: advances the fixed stage order
 * `find -> recover -> filter -> normalize -> export` entirely through injected
 * stage ports, and tracks every stage's lifecycle exclusively with the pure
 * `stage-state` transitions. It owns no algorithm of its own — elements,
 * removals, extractors, and exporters are reachable only through `StagePort`
 * implementations supplied by the caller.
 *
 * Module constraints:
 * - Pure: no DOM, no clock, no logger, no host globals, and no imports beyond
 *   the shared pipeline `contracts` and `stage-state`. It must stay importable
 *   in any environment without a DOM implementation.
 * - Fixed order: the five stages always run in the declared sequence. There is
 *   no user-defined reordering and no stage may recursively re-enter the
 *   pipeline.
 * - Fail-fast: a port that throws settles its own stage as `failed` and the
 *   error propagates unchanged; later stages are never invoked.
 *
 * RFC-2202 Story C adds `runOrchestratorWithPolicy`, an async policy wrapper
 * around the same fixed stage order. Policy concerns it owns:
 * - Source fallback: an ordered list of `OrchestratorSource`s is tried before
 *   the first stage; the first source that succeeds supplies the pipeline
 *   input and execution starts at `find`. A failed source never re-runs a
 *   stage, because fallback happens entirely before the stage pipeline.
 * - Per-stage retries: every stage port may be retried up to `maxRetries`
 *   times through the pure `retryStage` transition, so a retried stage keeps
 *   its full `failed ... succeeded` attempt history.
 * - Cancellation: the caller's `AbortSignal` is polled at every source
 *   attempt and every stage boundary; once aborted no further port runs and
 *   `OrchestratorAbortError` propagates.
 */

import type {
	ExportedOutput,
	FilteredContent,
	LocatedContent,
	NormalizedContent,
	RecoveredContent,
	StageName
} from './contracts';
import {
	completeStage,
	createStageState,
	retryStage,
	startStage,
	StageTransitionError,
	type StageState
} from './stage-state';

/** The fixed execution order of the successor pipeline stages. */
const STAGE_ORDER: readonly StageName[] = ['find', 'recover', 'filter', 'normalize', 'export'];

/** Closed stage-name vocabulary, mirroring `STAGE_ORDER`. */
const STAGE_NAMES: ReadonlySet<StageName> = new Set<StageName>(STAGE_ORDER);

/** Reason recorded on attempts settled via a skip directive. */
const SKIP_REASON = 'skip-directive';

/**
 * One pipeline stage behind an injected port.
 *
 * `run` executes the stage. `skip` produces the stage's output without
 * executing it — the encoding for policy-disabled stages — and must stay a
 * total function of its input, never throwing for well-formed envelopes.
 * Both are synchronous in Story B; async stages are a later RFC decision.
 */
export interface StagePort<I, O> {
	run(input: I): O;
	skip(input: I): O;
}

/**
 * The five fixed stage ports an orchestrator run consumes.
 *
 * `I` is the pipeline input handed to `find`, `E` is the content element type
 * threaded through the middle stages, and `V` is the exported value type.
 * The port input/output types chain the stages together exactly in
 * `STAGE_ORDER`, so the compiler rejects a wiring that skips or swaps a
 * hand-off.
 */
export interface OrchestratorPorts<I, E, V> {
	readonly find: StagePort<I, LocatedContent<E>>;
	readonly recover: StagePort<LocatedContent<E>, RecoveredContent<E>>;
	readonly filter: StagePort<RecoveredContent<E>, FilteredContent<E>>;
	readonly normalize: StagePort<FilteredContent<E>, NormalizedContent<E>>;
	readonly export: StagePort<NormalizedContent<E>, ExportedOutput<V>>;
}

/** Options for one orchestrator run. */
export interface OrchestratorOptions {
	/**
	 * Stages to execute through their `skip` port instead of `run`.
	 * Each stage may appear at most once; duplicates and unknown stage names
	 * throw `StageTransitionError` before any port is invoked.
	 */
	readonly skip?: readonly StageName[];
}

/**
 * One input source a policy run may fall back to (RFC-2202 Story C).
 *
 * `run` resolves the pipeline input for the `find` stage. It receives the
 * caller's abort signal and may return a promise; a rejected `run` moves the
 * policy to the next source instead of failing the run.
 */
export interface OrchestratorSource<I> {
	readonly id: string;
	run(signal?: AbortSignal): I | PromiseLike<I>;
}

/** Thrown when a policy run observes `options.signal.aborted`. */
export class OrchestratorAbortError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'OrchestratorAbortError';
	}
}

/** Options for one policy-aware orchestrator run. */
export interface OrchestratorPolicyOptions<I> extends OrchestratorOptions {
	/** Signal polled before every source attempt and stage boundary. */
	readonly signal?: AbortSignal;
	/**
	 * Ordered fallback sources tried before the first stage. The first
	 * source whose `run` resolves supplies the pipeline input; when every
	 * source fails, the last error propagates. An empty or omitted list uses
	 * `input` directly.
	 */
	readonly sources?: readonly OrchestratorSource<I>[];
	/**
	 * Retries granted to each stage port beyond its first attempt.
	 * Defaults to `0`; negative and non-finite values throw
	 * `StageTransitionError` before any source or port is invoked.
	 */
	readonly maxRetries?: number;
}

/** Result of one orchestrator run: the export envelope and per-stage states. */
export interface OrchestratorResult<V> {
	readonly output: ExportedOutput<V>;
	/** Final state of every stage, in `STAGE_ORDER`. Frozen. */
	readonly stages: readonly StageState[];
}

/**
 * Run the fixed five-stage pipeline over `input`.
 *
 * Stages execute exactly once each, in `STAGE_ORDER`, unless named in
 * `options.skip` (then via `port.skip`). Every stage's lifecycle state is
 * advanced through the pure `stage-state` transitions — `run` settles as
 * `succeeded`, `skip` as `skipped` — and the returned `stages` array is
 * frozen. A throwing port settles its own stage as `failed` and the error
 * propagates unchanged; no later stage runs.
 */
export function runOrchestrator<I, E, V>(
	input: I,
	ports: OrchestratorPorts<I, E, V>,
	options: OrchestratorOptions = {}
): OrchestratorResult<V> {
	const skip = validateSkipDirectives(options.skip);
	const states: StageState[] = [];

	const located = executeStage('find', skip.has('find'), states, ports.find, input);
	const recovered = executeStage('recover', skip.has('recover'), states, ports.recover, located);
	const filtered = executeStage('filter', skip.has('filter'), states, ports.filter, recovered);
	const normalized = executeStage(
		'normalize',
		skip.has('normalize'),
		states,
		ports.normalize,
		filtered
	);
	const exported = executeStage('export', skip.has('export'), states, ports.export, normalized);

	return { output: exported, stages: Object.freeze(states) };
}

/**
 * Run the fixed five-stage pipeline with retry, source-fallback, and
 * cancellation policy (RFC-2202 Story C).
 *
 * Source fallback happens entirely before the first stage: sources are tried
 * in order, a source error moves to the next source (the last error is kept
 * and rethrown if every source fails), and the first success resumes at
 * `find`. Each stage boundary then follows the same fixed order as
 * `runOrchestrator`: `run` stages succeed once or fail after exhausting
 * their `maxRetries` retries (the retried stage keeps its full
 * `failed ... succeeded` attempt history), `skip`-directed stages call
 * `port.skip` and settle as `skipped`, and an exhausted or throwing stage
 * propagates its original error without invoking any later stage. The
 * signal is polled before every source attempt and stage boundary; once
 * aborted, `OrchestratorAbortError` propagates and no further port runs.
 *
 * Ports stay synchronous; their results are awaited through
 * `Promise.resolve` so a port may upgrade to async without a policy change.
 */
export async function runOrchestratorWithPolicy<I, E, V>(
	input: I,
	ports: OrchestratorPorts<I, E, V>,
	options: OrchestratorPolicyOptions<I> = {}
): Promise<OrchestratorResult<V>> {
	const skip = validateSkipDirectives(options.skip);
	const maxRetries = validateMaxRetries(options.maxRetries);
	const signal = options.signal;
	const states: StageState[] = [];

	const pipelineInput = await resolvePipelineInput(input, options.sources, signal);

	const located = await executeStageWithPolicy(
		'find',
		skip.has('find'),
		ports.find,
		pipelineInput,
		maxRetries,
		signal,
		states
	);
	const recovered = await executeStageWithPolicy(
		'recover',
		skip.has('recover'),
		ports.recover,
		located,
		maxRetries,
		signal,
		states
	);
	const filtered = await executeStageWithPolicy(
		'filter',
		skip.has('filter'),
		ports.filter,
		recovered,
		maxRetries,
		signal,
		states
	);
	const normalized = await executeStageWithPolicy(
		'normalize',
		skip.has('normalize'),
		ports.normalize,
		filtered,
		maxRetries,
		signal,
		states
	);
	const exported = await executeStageWithPolicy(
		'export',
		skip.has('export'),
		ports.export,
		normalized,
		maxRetries,
		signal,
		states
	);

	return { output: exported, stages: Object.freeze(states) };
}

/**
 * Resolve the pipeline input through the ordered fallback sources.
 *
 * Without sources (or with an empty list) the passed `input` is used as-is.
 * Each source attempt is preceded by an abort check and receives the signal;
 * a throwing or rejecting source moves to the next one, keeping the last
 * error so it can propagate unchanged when every source fails.
 */
async function resolvePipelineInput<I>(
	input: I,
	sources: readonly OrchestratorSource<I>[] | undefined,
	signal: AbortSignal | undefined
): Promise<I> {
	if (!sources || sources.length === 0) {
		return input;
	}
	let lastError: unknown;
	for (const source of sources) {
		throwIfAborted(signal, `before source '${source.id}'`);
		try {
			return await Promise.resolve(source.run(signal));
		} catch (error) {
			lastError = error;
		}
	}
	throw lastError;
}

/**
 * Execute one stage under retry and cancellation policy.
 *
 * A skip-directed stage invokes `port.skip` once and settles as `skipped`.
 * A running stage retries its port up to `maxRetries` extra times through
 * the pure `retryStage` transition, so the settled state keeps every failed
 * attempt before the final `succeeded` one. When retries are exhausted the
 * stage settles as `failed` and the original error propagates unchanged.
 * The signal is polled before every port invocation; once aborted the
 * `OrchestratorAbortError` propagates and the port is never called.
 */
async function executeStageWithPolicy<S extends StageName, I, O>(
	stage: S,
	skipStage: boolean,
	port: StagePort<I, O>,
	input: I,
	maxRetries: number,
	signal: AbortSignal | undefined,
	states: StageState[]
): Promise<O> {
	if (skipStage) {
		throwIfAborted(signal, `before stage '${stage}'`);
		let state = startStage(createStageState(stage), attemptId(stage, 1));
		const output = await Promise.resolve(port.skip(input));
		state = completeStage(state, 'skipped', SKIP_REASON);
		states.push(state);
		return output;
	}

	let state = createStageState(stage);
	let lastError: unknown;
	const maxAttempts = maxRetries + 1;
	let attemptCount = 0;
	while (attemptCount < maxAttempts) {
		throwIfAborted(signal, `before stage '${stage}'`);
		attemptCount += 1;
		const attempt = attemptId(stage, attemptCount);
		state = attemptCount === 1 ? startStage(state, attempt) : retryStage(state, attempt);
		try {
			const output = await Promise.resolve(port.run(input));
			state = completeStage(state, 'succeeded');
			states.push(state);
			return output;
		} catch (error) {
			lastError = error;
			state = completeStage(state, 'failed', describeError(error));
		}
	}
	states.push(state);
	throw lastError;
}

/**
 * Execute one stage: `pending -> running -> succeeded | skipped`, recording
 * the final state in `states`. On error the current attempt settles as
 * `failed` (keeping the recorded history truthful for Story C's retry
 * policy) and the original error is rethrown unchanged so the orchestrator
 * stops before invoking any later stage.
 */
function executeStage<S extends StageName, I, O>(
	stage: S,
	skipStage: boolean,
	states: StageState[],
	port: StagePort<I, O>,
	input: I
): O {
	let state = startStage(createStageState(stage), attemptId(stage, 1));
	try {
		const output = skipStage ? port.skip(input) : port.run(input);
		state = completeStage(
			state,
			skipStage ? 'skipped' : 'succeeded',
			skipStage ? SKIP_REASON : undefined
		);
		states.push(state);
		return output;
	} catch (error) {
		completeStage(state, 'failed', describeError(error));
		throw error;
	}
}

/**
 * Validate skip directives before any port is invoked. Unknown stage names
 * and duplicates (the same stage would otherwise run through both `skip` and
 * ambiguity in the state history) are rejected with `StageTransitionError`.
 */
function validateSkipDirectives(directives: readonly StageName[] | undefined): ReadonlySet<StageName> {
	const skip = new Set<StageName>();
	if (!directives) {
		return skip;
	}
	for (const stage of directives) {
		if (!STAGE_NAMES.has(stage)) {
			throw new StageTransitionError(
				`runOrchestrator: unknown stage '${String(stage)}' in skip directives`
			);
		}
		if (skip.has(stage)) {
			throw new StageTransitionError(
				`runOrchestrator: duplicate skip directive for stage '${String(stage)}'`
			);
		}
		skip.add(stage);
	}
	return skip;
}

/**
 * Validate the retry budget before any source or port is invoked. Negative
 * and non-finite (or non-integer) values are rejected with
 * `StageTransitionError`; an omitted budget means zero retries.
 */
function validateMaxRetries(maxRetries: number | undefined): number {
	if (maxRetries === undefined) {
		return 0;
	}
	if (typeof maxRetries !== 'number' || !Number.isInteger(maxRetries) || maxRetries < 0) {
		throw new StageTransitionError(
			`runOrchestratorWithPolicy: maxRetries must be a non-negative finite integer, received ${String(maxRetries)}`
		);
	}
	return maxRetries;
}

/** Throw `OrchestratorAbortError` when the caller's signal is already aborted. */
function throwIfAborted(signal: AbortSignal | undefined, boundary: string): void {
	if (signal?.aborted) {
		throw new OrchestratorAbortError(
			`runOrchestratorWithPolicy: aborted ${boundary}`
		);
	}
}

/** Deterministic attempt id for a stage's nth execution in a run. */
function attemptId(stage: StageName, attempt: number): string {
	return `${stage}-attempt-${String(attempt)}`;
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
