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
 *   error propagates unchanged; later stages are never invoked. Retry,
 *   fallback, and AbortSignal policy are deliberately out of scope here and
 *   belong to RFC-2202 Story C.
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
	let state = startStage(createStageState(stage), attemptId(stage));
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

/** Deterministic attempt id for a stage's first execution in a run. */
function attemptId(stage: StageName): string {
	return `${stage}-attempt-1`;
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
