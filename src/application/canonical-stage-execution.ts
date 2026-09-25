/**
 * RFC-6201 Story C: canonical five-stage execution wiring as an explicit
 * application helper.
 *
 * The wiring historically lived inline at the tail of the canonical attempt
 * body (`runAttemptCanonical` on the application session): hand the closed
 * `PipelineAttemptInput` to the single five-stage core orchestrator together
 * with the stage adapters built by `createStagePorts`, commit the cover-image
 * upgrade exactly once after the orchestrated attempt returns, and return the
 * canonical export payload value.
 *
 * The helper is a verbatim restructuring of that wiring — same single
 * orchestrator call, same ports factory, same one-shot commit timing, same
 * payload projection — so behavior is unchanged. Errors propagate unchanged
 * to the caller's canonical error recovery (`canonical-error-recovery.ts`);
 * nothing here catches, retries, or falls back. No stage logic, no
 * compatibility aliases, no second export contract.
 *
 * All host and dependency access is injected; the helper imports no
 * extraction session, legacy response type, or public facade.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { PipelineAttemptInput, StageContentElement, StageHost } from '../stages/ports';
import { createStagePorts } from '../stages/ports';
import { runOrchestrator, type OrchestratorPorts, type OrchestratorResult } from '../core/pipeline/orchestrator';

const runCanonicalStages: CanonicalStageOrchestratorRunner = runOrchestrator;
const createCanonicalStagePorts: CanonicalStagePortFactory = createStagePorts;

/** Orchestrator runner: same signature as the unique `runOrchestrator`. */
export type CanonicalStageOrchestratorRunner = typeof runOrchestrator<
	PipelineAttemptInput,
	StageContentElement,
	CanonicalStageExport
>;

/** Stage-ports factory: same signature as the unique `createStagePorts`. */
export type CanonicalStagePortFactory = typeof createStagePorts;

/**
 * Minimal explicit dependencies the execution helper needs beyond the host:
 * the orchestrator runner and the stage-ports factory. Injectable for
 * contract tests; both default to the single production implementations.
 */
export interface CanonicalStageExecutionDeps {
	/** The unique five-stage orchestrator (`src/core/pipeline/orchestrator.ts`). */
	readonly runStages: CanonicalStageOrchestratorRunner;
	/** The unique stage-adapter factory (`src/stages/ports.ts`). */
	readonly createPorts: CanonicalStagePortFactory;
}

/**
 * Execute one orchestrated canonical attempt.
 *
 * Semantics frozen from the inline wiring:
 * - exactly one `runStages(input, createPorts(host, input))` call — the fixed
 *   five-stage order (find → recover → filter → normalize → export) with no
 *   skip directives and no observer;
 * - the cover-image upgrade commits exactly once, only after the orchestrator
 *   returned successfully (never on the throw path);
 * - the return value is the orchestrated export payload value
 *   (`orchestrated.output.payload.value`), verbatim.
 *
 * Orchestrator/stage errors propagate unchanged; the caller's canonical
 * error recovery handles them.
 */
export function executeCanonicalStages(
	host: StageHost,
	input: PipelineAttemptInput,
	commitCoverImageUpgrade: () => void,
	deps: CanonicalStageExecutionDeps = {
		runStages: runCanonicalStages,
		createPorts: createCanonicalStagePorts
	}
): CanonicalStageExport {
	const orchestrated: OrchestratorResult<CanonicalStageExport> = deps.runStages(
		input,
		deps.createPorts(host, input)
	);
	commitCoverImageUpgrade();
	return orchestrated.output.payload.value;
}

/** Exported for contract tests that need the port type shape; not public API. */
export type CanonicalStagePorts = OrchestratorPorts<
	PipelineAttemptInput,
	StageContentElement,
	CanonicalStageExport
>;
