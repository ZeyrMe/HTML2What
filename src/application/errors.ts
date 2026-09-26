/**
 * Structured public error classes for the extraction entry (RFC-2101/2102).
 *
 * Owned by the application layer since RFC-2401 Story B: the use case throws
 * them. The application errors are the engine's internal structured
 * input/clone contract and carry no upstream branding.
 */

import type { InputError, InputErrorCode } from '../core/input/contracts';
import type { CloneError, CloneErrorCode } from '../dom/contracts';

/**
 * Structured invalid-input error surfaced by the extraction entry points when
 * the processing context cannot be created (RFC-2101 Story C bridge).
 */
export class ReadInputError extends Error {
	readonly code: InputErrorCode;

	constructor(error: InputError) {
		super(`read-input ${error.code}: ${error.message}`);
		this.name = 'ReadInputError';
		this.code = error.code;
	}
}

/**
 * Structured clone error thrown when the engine-owned working document cannot
 * be created (RFC-2102 Story B). Callers must treat the input document as
 * untouched — a failed clone never falls back to mutating the source.
 */
export class WorkingDocumentCloneError extends Error {
	readonly code: CloneErrorCode;

	constructor(error: CloneError) {
		super(`working-document-clone ${error.code}: ${error.message}`);
		this.name = 'WorkingDocumentCloneError';
		this.code = error.code;
	}
}

/**
 * Structured fail-closed error thrown at the application boundary when a
 * five-stage export payload violates the closed `CanonicalStageExport`
 * contract (RFC-6201 Story C). The boundary never projects an invalid stage
 * shape onto the canonical extraction result; the error propagates to the
 * caller as an engine contract violation (no silent fallback).
 */
export class CanonicalStageContractError extends Error {
	readonly code = 'invalid-stage-export' as const;

	constructor(detail: string) {
		super(`canonical-stage invalid-stage-export: ${detail}`);
		this.name = 'CanonicalStageContractError';
	}
}
