/**
 * Stage contracts for the successor pipeline (RFC-2201 Story A).
 *
 * These types define the immutable hand-off envelope between pipeline
 * stages. Every stage produces a frozen envelope whose `stage` field
 * discriminates the payload shape, carries stage diagnostics, and
 * references the input source it was derived from. Downstream stages
 * inherit `source` from their predecessor so the provenance chain
 * stays stable from location through export.
 */

export type StageName = 'find' | 'recover' | 'filter' | 'normalize' | 'export';

export interface StageDiagnostic {
	readonly code: string;
	readonly message: string;
	readonly recoverable?: boolean;
}

export interface StageSourceReference {
	readonly id: string;
	readonly kind: string;
}

export interface StageEnvelope<S extends StageName, P> {
	readonly stage: S;
	readonly payload: P;
	readonly diagnostics: readonly StageDiagnostic[];
	readonly source: StageSourceReference;
}

export interface LocatedPayload<E = unknown> {
	readonly root: E;
	readonly titleRoot: E | null;
	readonly relatedRoots: readonly E[];
	readonly confidence: number;
	readonly evidence: readonly string[];
}

export interface RecoveredPayload<E = unknown> {
	readonly root: E;
	readonly changes: readonly string[];
}

export interface FilteredPayload<E = unknown> {
	readonly root: E;
	readonly removedCount: number;
}

export interface NormalizedPayload<E = unknown> {
	readonly root: E;
	readonly html: string;
}

export interface ExportPayload<V = unknown> {
	readonly format: string;
	readonly value: V;
}

export type LocatedContent<E = unknown> = StageEnvelope<'find', LocatedPayload<E>>;

export type RecoveredContent<E = unknown> = StageEnvelope<'recover', RecoveredPayload<E>>;

export type FilteredContent<E = unknown> = StageEnvelope<'filter', FilteredPayload<E>>;

export type NormalizedContent<E = unknown> = StageEnvelope<'normalize', NormalizedPayload<E>>;

export type ExportedOutput<V = unknown> = StageEnvelope<'export', ExportPayload<V>>;

export function createLocatedContent<E>(
	payload: LocatedPayload<E>,
	source: StageSourceReference,
	diagnostics: readonly StageDiagnostic[] = []
): LocatedContent<E> {
	const envelope: LocatedContent<E> = {
		stage: 'find',
		payload: Object.freeze(payload),
		diagnostics: Object.freeze(diagnostics),
		source: Object.freeze(source)
	};
	return Object.freeze(envelope);
}

export function createRecoveredContent<E>(
	payload: RecoveredPayload<E>,
	previous: LocatedContent<E>,
	diagnostics: readonly StageDiagnostic[] = []
): RecoveredContent<E> {
	const envelope: RecoveredContent<E> = {
		stage: 'recover',
		payload: Object.freeze(payload),
		diagnostics: Object.freeze(diagnostics),
		source: previous.source
	};
	return Object.freeze(envelope);
}

export function createFilteredContent<E>(
	payload: FilteredPayload<E>,
	previous: RecoveredContent<E>,
	diagnostics: readonly StageDiagnostic[] = []
): FilteredContent<E> {
	const envelope: FilteredContent<E> = {
		stage: 'filter',
		payload: Object.freeze(payload),
		diagnostics: Object.freeze(diagnostics),
		source: previous.source
	};
	return Object.freeze(envelope);
}

export function createNormalizedContent<E>(
	payload: NormalizedPayload<E>,
	previous: FilteredContent<E>,
	diagnostics: readonly StageDiagnostic[] = []
): NormalizedContent<E> {
	const envelope: NormalizedContent<E> = {
		stage: 'normalize',
		payload: Object.freeze(payload),
		diagnostics: Object.freeze(diagnostics),
		source: previous.source
	};
	return Object.freeze(envelope);
}

export function createExportedOutput<V>(
	payload: ExportPayload<V>,
	previous: NormalizedContent,
	diagnostics: readonly StageDiagnostic[] = []
): ExportedOutput<V> {
	const envelope: ExportedOutput<V> = {
		stage: 'export',
		payload: Object.freeze(payload),
		diagnostics: Object.freeze(diagnostics),
		source: previous.source
	};
	return Object.freeze(envelope);
}
