/**
 * RFC-5201 Story B — composition root for the built-in exporter capability
 * matrix.
 *
 * Wires the pure claim table in `exporters/capabilities/built-in` to the
 * full registered behavior set: the behavior ids *and* the fixture
 * references both come from `initialBehaviorRegistry` (RFC-3201 Story B),
 * so the matrix never hand-duplicates behavior data. The build happens once
 * at module load and fails closed — a behavior without matrix coverage, a
 * stale claim kind, or any descriptor violation throws immediately instead
 * of shipping a partial matrix.
 *
 * This module lives outside `src/exporters/` on purpose: the exporter
 * module boundary forbids runtime imports of the behavior registry, so the
 * engine-side composition injects the ids (exactly the dependency direction
 * RFC-5201 requires — exporters never gain a reverse dependency on the
 * page-understanding side).
 */

import { initialBehaviorRegistry } from './profile/behaviors/registry';
import { assertBuiltinCapabilityMatrix } from './exporters/capabilities/built-in';
import type { CapabilityRegistry } from './exporters/capabilities/registry';

/**
 * The shared, immutable built-in capability matrix (five formats x every
 * registered behavior). Invalid Story B data is a programming error and
 * fails loudly at load time.
 */
export const builtinCapabilityRegistry: CapabilityRegistry = assertBuiltinCapabilityMatrix(
	initialBehaviorRegistry.listBehaviors().map((behavior) => ({
		id: behavior.id,
		fixtureRefs: behavior.fixtureRefs,
	}))
);

/** Convenience re-export: descriptor and claim table types/data. */
export {
	buildBuiltinCapabilityMatrix,
	BUILTIN_CAPABILITY_CLAIMS,
	type BuiltinBehaviorSeed,
	type BuiltinMatrixIssue,
	type BuiltinMatrixResult,
} from './exporters/capabilities/built-in';
export { CAPABILITY_FORMATS, isCapabilityFormat, type CapabilityFormat } from './exporters/capabilities/formats';
export { generateCapabilityMatrixReport } from './exporters/capabilities/report';
export {
	summarizeExportLoss,
	type LossSummary,
	type LossSummaryInput,
	type LossSummaryItem,
	type LossSummaryIssue,
	type LossSummaryIssueCode,
	type LossSummaryResult,
} from './exporters/capabilities/loss-summary';
export type {
	CapabilityDescriptor,
	CapabilityFallback,
	CapabilityGranularity,
} from './exporters/capabilities/types';
export {
	buildCapabilityDegradationFinalSummary,
	type CapabilityDegradationFinalSummary,
	type FinalSummaryDegradationRow,
	type FinalSummaryEntryInput,
	type FinalSummaryFormatMatrixRow,
	type FinalSummaryIssue,
	type FinalSummaryIssueCode,
	type FinalSummaryManifestInput,
	type FinalSummaryResult,
	type FinalSummarySummaryInput,
} from './exporters/capabilities/final-summary';
export type { CapabilityRegistry } from './exporters/capabilities/registry';
