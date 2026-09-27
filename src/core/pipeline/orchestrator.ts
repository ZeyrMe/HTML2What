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
 * - Pure: no DOM, no host globals, and no imports beyond the shared pipeline
 *   `contracts`, `stage-state`, and `stage-events`. The only clock it can
 *   touch is the caller-injected `MonotonicClock` behind
 *   `OrchestratorOptions.observer`; there is no wall-clock or logger access,
 *   so it must stay importable in any environment without a DOM
 *   implementation.
 * - Fixed order: the five stages always run in the declared sequence. There is
 *   no user-defined reordering and no stage may recursively re-enter the
 *   pipeline.
 * - Fail-fast: a port that throws settles its own stage as `failed` and the
 *   error propagates unchanged; later stages are never invoked.
 *
 * RFC-7301 retired the historical async policy wrapper that used to live
 * in this module. Source
 * fallback, attempt retry, and cancellation are owned exclusively by the
 * canonical application policy contracts
 * (`application/canonical-async-extraction.ts`,
 * `application/canonical-attempt-policy.ts`, `sources/fallback-policy.ts`);
 * this module stays the pure fixed-order runner only.
 *
 * RFC-2203 Story B adds optional stage observation. When the caller supplies
 * an `observer`, every attempt reads its injected `MonotonicClock` before the
 * port runs, publishes a `start` event, and settles with one terminal
 * `success`/`skip`/`failure` event whose `durationMs` is the monotonic clock
 * delta; the settling duration is also recorded in the result's `timings`.
 * Listener failures are isolated — they never alter stage output, the
 * original stage error, or timings, and nothing is written to the console.
 * Without an observer no clock is read and no event is constructed.
 *
 * RFC-3301 Story B adds the unknown-catch-value error boundary: when an
 * observer supplies `onFailure`, every failed stage attempt additionally
 * produces an immutable terminal `PipelineFailure` through the pure catalog
 * mapper (`mapThrownToPipelineFailure`). Hook failures are isolated exactly
 * like listener failures, and — critically — the original thrown value still
 * propagates unchanged to the caller, so no exception is swallowed and
 * existing behavior/API stay compatible.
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
	createStageEvent,
	mapStageError,
	type StageEvent
} from './stage-events';
import {
	mapThrownToPipelineFailure,
	type FailureBoundary,
	type PipelineFailure
} from '../../diagnostics/error-mapper';
import {
	completeStage,
	createStageState,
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

/**
 * Monotonic time source injected by the caller (RFC-2203 Story B).
 *
 * The orchestrator never reads a host clock: when observation is enabled,
 * this port is the only time source, so durations are deterministic under a
 * fake clock and immune to wall-clock skew across environments.
 */
export interface MonotonicClock {
	/** Monotonic timestamp in milliseconds. */
	now(): number;
}

/**
 * Observation wiring for one orchestrator run (RFC-2203 Story B).
 *
 * `clock` measures stage durations and `listener` receives every lifecycle
 * event as `start` -> `success` | `skip` | `failure` per attempt. Events
 * carry only summaries and cause-free error snapshots — never DOM nodes or
 * full document bodies. A throwing listener is isolated by contract and
 * never changes stage output, the original stage error, or timings.
 */
export interface StageObserver {
	/** Monotonic clock used for every stage duration. */
	readonly clock: MonotonicClock;
	/** Optional synchronous event sink. Its failures are swallowed. */
	readonly listener?: (event: StageEvent) => void;
	/**
	 * Optional terminal-failure sink (RFC-3301 Story B). Called once for
	 * every failed stage attempt with an immutable `PipelineFailure` mapped
	 * from the caught value through the Story A catalog. The original error
	 * is still rethrown by the orchestrator; this hook only makes the stable
	 * diagnostic observable. Its failures are swallowed.
	 */
	readonly onFailure?: (failure: PipelineFailure) => void;
}

/** Options for one orchestrator run. */
export interface OrchestratorOptions {
	/**
	 * Stages to execute through their `skip` port instead of `run`.
	 * Each stage may appear at most once; duplicates and unknown stage names
	 * throw `StageTransitionError` before any port is invoked.
	 */
	readonly skip?: readonly StageName[];
	/**
	 * Observation wiring (RFC-2203 Story B). When provided, every attempt
	 * publishes `start` plus one terminal event to `observer.listener` and
	 * the settling duration of each stage is recorded in the result's
	 * `timings`. When omitted, no clock is read and no event is published.
	 */
	readonly observer?: StageObserver;
}

/** Thrown when a cooperative cancellation boundary observes an aborted signal. */
export class OrchestratorAbortError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'OrchestratorAbortError';
	}
}

/** Result of one orchestrator run: the export envelope, per-stage states, and stage timings. */
export interface OrchestratorResult<V> {
	readonly output: ExportedOutput<V>;
	/** Final state of every stage, in `STAGE_ORDER`. Frozen. */
	readonly stages: readonly StageState[];
	/**
	 * Monotonic duration of each stage's settling attempt, in milliseconds
	 * (RFC-2203 Story B). Frozen. Every stage name is always present; without
	 * an observer all stages keep `0`.
	 */
	readonly timings: Readonly<Record<StageName, number>>;
}

/**
 * Run the fixed five-stage pipeline over `input`.
 *
 * Stages execute exactly once each, in `STAGE_ORDER`, unless named in
 * `options.skip` (then via `port.skip`). Every stage's lifecycle state is
 * advanced through the pure `stage-state` transitions — `run` settles as
 * `succeeded`, `skip` as `skipped` — and the returned `stages` array is
 * frozen. A throwing port settles its own stage as `failed` and the error
 * propagates unchanged; no later stage runs. When `options.observer` is
 * supplied, each stage publishes its `start` plus one terminal event and
 * records its duration in `timings` (RFC-2203 Story B); without an observer
 * no clock is read and every timing stays `0`.
 */
export function runOrchestrator<I, E, V>(
	input: I,
	ports: OrchestratorPorts<I, E, V>,
	options: OrchestratorOptions = {}
): OrchestratorResult<V> {
	const skip = validateSkipDirectives(options.skip);
	const states: StageState[] = [];
	const timings = createTimingsRecord();
	const instrumentation = createStageInstrumentation(options.observer, timings);

	const located = executeStage('find', skip.has('find'), states, ports.find, input, instrumentation);
	const recovered = executeStage(
		'recover',
		skip.has('recover'),
		states,
		ports.recover,
		located,
		instrumentation
	);
	const filtered = executeStage(
		'filter',
		skip.has('filter'),
		states,
		ports.filter,
		recovered,
		instrumentation
	);
	const normalized = executeStage(
		'normalize',
		skip.has('normalize'),
		states,
		ports.normalize,
		filtered,
		instrumentation
	);
	const exported = executeStage(
		'export',
		skip.has('export'),
		states,
		ports.export,
		normalized,
		instrumentation
	);

	return { output: exported, stages: Object.freeze(states), timings: Object.freeze(timings) };
}

/**
 * Execute one stage: `pending -> running -> succeeded | skipped`, recording
 * the final state in `states`. On error the current attempt settles as
 * `failed` and the original error is rethrown unchanged so the orchestrator
 * stops before invoking any later stage. Observation follows RFC-2203 Story
 * B: the `start` timestamp is taken and its event published before the port
 * call, and exactly one terminal `success`/`skip`/`failure` event follows;
 * listener failures are isolated by the instrumentation itself.
 */
function executeStage<S extends StageName, I, O>(
	stage: S,
	skipStage: boolean,
	states: StageState[],
	port: StagePort<I, O>,
	input: I,
	instrumentation: StageInstrumentation
): O {
	const attempt = attemptId(stage, 1);
	let state = startStage(createStageState(stage), attempt);
	const probe = instrumentation.begin(stage, attempt);
	try {
		const output = skipStage ? port.skip(input) : port.run(input);
		state = completeStage(
			state,
			skipStage ? 'skipped' : 'succeeded',
			skipStage ? SKIP_REASON : undefined
		);
		probe.settle(skipStage ? 'skip' : 'success');
		states.push(state);
		return output;
	} catch (error) {
		completeStage(state, 'failed', describeError(error));
		probe.fail(error);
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

/** Deterministic attempt id for a stage's nth execution in a run. */
function attemptId(stage: StageName, attempt: number): string {
	return `${stage}-attempt-${String(attempt)}`;
}

/** Terminal event kinds a stage attempt settles into on success. */
type AttemptOutcome = 'success' | 'skip';

/**
 * Attempt-scoped observation handle (RFC-2203 Story B). Created by
 * {@link StageInstrumentation.begin} right before the port call; exactly one
 * terminal method is invoked after the port settles.
 */
interface StageAttemptProbe {
	/** Publish the attempt's `success`/`skip` event and record its duration. */
	settle(outcome: AttemptOutcome): void;
	/** Publish the attempt's `failure` event for `cause` (cause-free snapshot). */
	fail(cause: unknown): void;
}

/** Per-run observation wiring threaded through every stage execution. */
interface StageInstrumentation {
	/**
	 * Read the start timestamp from the injected clock and publish the
	 * attempt's `start` event, before the port is invoked.
	 */
	begin(stage: StageName, attemptId: string): StageAttemptProbe;
	/**
	 * Hand `cause` to the observer's `onFailure` hook as a mapped
	 * `PipelineFailure` (RFC-3301 Story B). Isolated by contract.
	 */
	reportFailure(boundary: FailureBoundary, attempt: string | undefined, cause: unknown): void;
}

/** Fully inert probe: no clock read, no event, no timing written. */
const DISABLED_ATTEMPT_PROBE: StageAttemptProbe = {
	settle: () => undefined,
	fail: () => undefined
};

/** Fully inert instrumentation returned when no observer was supplied. */
const DISABLED_INSTRUMENTATION: StageInstrumentation = {
	begin: () => DISABLED_ATTEMPT_PROBE,
	reportFailure: () => undefined
};

/**
 * Fresh timings record for one run; every stage key is always present so
 * callers can read any stage without a lookup guard.
 */
function createTimingsRecord(): Record<StageName, number> {
	return { find: 0, recover: 0, filter: 0, normalize: 0, export: 0 };
}

/**
 * Wire one run's observation (RFC-2203 Story B).
 *
 * Without an observer a fully inert implementation is returned: no clock is
 * read, no listener is invoked, and no event is constructed. With an
 * observer, each attempt reads the injected monotonic clock before the port
 * call, publishes `start`, and its terminal event carries the clock delta as
 * `durationMs` plus the settling duration in `timings`. Listener failures
 * are isolated by contract: they are swallowed here so they can never alter
 * stage output, the original stage error, timings, or the console. Events
 * are built with `createStageEvent`/`mapStageError`, so they never carry DOM
 * nodes or full document bodies.
 *
 * RFC-3301 Story B: when `observer.onFailure` is supplied, every failed
 * attempt also maps the caught value through the catalog-backed mapper and
 * hands the immutable terminal failure to the hook. The mapping and the
 * hook are both isolated, and the original value still propagates unchanged.
 */
function createStageInstrumentation(
	observer: StageObserver | undefined,
	timings: Record<StageName, number>
): StageInstrumentation {
	if (!observer) {
		return DISABLED_INSTRUMENTATION;
	}
	const clock = observer.clock;
	const listener = observer.listener;
	const onFailure = observer.onFailure;
	const publish = (event: StageEvent): void => {
		if (listener === undefined) {
			return;
		}
		try {
			listener(event);
		} catch {
			// Isolated by contract: a failing listener must not change the stage
			// output, the original stage error, the recorded timings, or produce
			// any console side effect (RFC-2203 Story B).
		}
	};
	const reportFailure = (boundary: FailureBoundary, attempt: string | undefined, cause: unknown): void => {
		if (onFailure === undefined) {
			return;
		}
		try {
			// RFC-3301 Story B error boundary: map the unknown catch value to a
			// stable, immutable terminal failure. The original `cause` is retained
			// on the failure and still rethrown by the stage execution above.
			onFailure(mapThrownToPipelineFailure(cause, boundary, { attemptId: attempt }));
		} catch {
			// Isolated by contract, same as `publish` above.
		}
	};
	return {
		reportFailure,
		begin(stage, attempt) {
			const startedAt = clock.now();
			publish(createStageEvent({ type: 'start', stage, attemptId: attempt }));
			return {
				settle(outcome) {
					const durationMs = clock.now() - startedAt;
					timings[stage] = durationMs;
					publish(
						createStageEvent({
							type: outcome,
							stage,
							attemptId: attempt,
							durationMs
						})
					);
				},
				fail(cause) {
					const durationMs = clock.now() - startedAt;
					publish(
						createStageEvent({
							type: 'failure',
							stage,
							attemptId: attempt,
							durationMs,
							error: mapStageError(cause)
						})
					);
					reportFailure(stage, attempt, cause);
				}
			};
		}
	};
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
