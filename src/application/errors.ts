/**
 * Structured public error classes for the extraction entry (RFC-2101/2102).
 *
 * Owned by the application layer since RFC-2401 Story B: the use case throws
 * them. The historical `Defuddle` facade re-export (`src/defuddle.ts`) was
 * deleted by RFC-6201 Story D batch 3; the classes remain the engine's
 * structured input/clone error contract.
 */

import type { InputError, InputErrorCode } from '../core/input/contracts';
import type { CloneError, CloneErrorCode } from '../dom/contracts';

/**
 * Structured invalid-input error surfaced by the extraction entry points when
 * the processing context cannot be created (RFC-2101 Story C bridge).
 */
export class DefuddleInputError extends Error {
	readonly code: InputErrorCode;

	constructor(error: InputError) {
		super(`[defuddle] ${error.code}: ${error.message}`);
		this.name = 'DefuddleInputError';
		this.code = error.code;
	}
}

/**
 * Structured clone error thrown when the engine-owned working document cannot
 * be created (RFC-2102 Story B). Callers must treat the input document as
 * untouched — a failed clone never falls back to mutating the source.
 */
export class DefuddleCloneError extends Error {
	readonly code: CloneErrorCode;

	constructor(error: CloneError) {
		super(`[defuddle] clone-${error.code}: ${error.message}`);
		this.name = 'DefuddleCloneError';
		this.code = error.code;
	}
}
