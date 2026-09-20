/**
 * RFC-4201 Story B — runtime validation of handler params and results.
 *
 * Total, never-throwing validators that enforce the handler ABI at runtime:
 * - a handler's published params schema must itself be well-formed (closed
 *   primitive types, only declared definition fields);
 * - params values supplied by (possibly remote) rules must be plain data —
 *   closed-set primitives only, no functions, no remote implementations;
 * - a `HandlerResult` must carry a valid `changed`/`status`/
 *   `diagnostics`/`provenance`/`profilePatch`/`protectedElements` shape and
 *   satisfy the status invariants (`failed` requires at least one
 *   diagnostic; unknown statuses and undeclared result fields are rejected;
 *   protection markers are closed to the ABI vocabulary).
 *
 * Module constraints (engineering constraints / RFC-4201):
 * - Pure and DOM-free: no imports besides pure type/data modules, no host
 *   globals, no `fetch`/storage/exporter surface, no concrete DOM classes.
 *   Elements are validated structurally against the {@link DomElement}
 *   shape, never against an implementation.
 * - No `any`, no type-escape assertions, no metaprogramming.
 * - All emitted errors are frozen plain data; validators never throw on
 *   handler-shaped or adversarial input.
 *
 * Registry-level concerns (duplicate ids, dependency cycles, version
 * ranges) are RFC-4202 and deliberately out of scope.
 */

import type {
	DiagnosticCode,
	DiagnosticLocation,
	DiagnosticRecord
} from '../diagnostics/catalog';
import { validateDiagnosticDetails } from '../diagnostics/catalog';
import type { ProvenanceInput } from '../diagnostics/provenance';
import { createCanonicalProvenanceEntry } from '../diagnostics/provenance';
import type {
	DomElement,
	HandlerParamDefinition,
	HandlerParamsSchema,
	HandlerParamType,
	HandlerProfilePatch,
	HandlerProtectionMarker,
	HandlerResult,
	HandlerStage,
	HandlerStatus
} from './contracts';

// ---------------------------------------------------------------------------
// Shared error shape
// ---------------------------------------------------------------------------

/** Why a params schema, params value, or result was rejected. */
export type HandlerValidationReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'unknown-type'
	| 'wrong-type'
	| 'missing-required-field'
	| 'not-a-boolean'
	| 'not-a-string'
	| 'not-finite-number'
	| 'unknown-status'
	| 'failed-without-diagnostics'
	| 'invalid-diagnostic'
	| 'invalid-provenance'
	| 'invalid-profile-patch'
	| 'invalid-protection-marker'
	| 'not-an-element';

/** One frozen validation error; `field`/`index` name the offender when known. */
export interface HandlerValidationError {
	readonly reason: HandlerValidationReason;
	readonly field?: string;
	readonly index?: number;
}

/** Discriminated result shared by all validators in this module. */
export type HandlerValidationResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: HandlerValidationError };

function fail(
	reason: HandlerValidationReason,
	field?: string,
	index?: number
): { ok: false; error: HandlerValidationError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {}),
			...(index !== undefined ? { index } : {})
		})
	};
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** Closed set of param types a schema may declare. */
const PARAM_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'boolean']);

/** Closed set of fields a `HandlerParamDefinition` may carry. */
const PARAM_DEFINITION_FIELDS: ReadonlySet<string> = new Set([
	'type',
	'required',
	'description'
]);

/** Closed set of handler statuses (ABI). */
const HANDLER_STATUSES: ReadonlySet<string> = new Set(['applied', 'skipped', 'failed']);

/** Closed set of protection marker reasons (ABI). */
const PROTECTION_REASONS: ReadonlySet<string> = new Set(['verbatim', 'security']);

/** Closed set of fields a `HandlerResult` may carry. */
const RESULT_FIELDS: ReadonlySet<string> = new Set([
	'changed',
	'status',
	'diagnostics',
	'provenance',
	'profilePatch',
	'protectedElements'
]);

/** Closed set of fields a `HandlerProfilePatch` may carry. */
const PROFILE_PATCH_FIELDS: ReadonlySet<string> = new Set(['nodeIds']);

/** Closed set of fields a `HandlerProtectionMarker` may carry. */
const PROTECTION_MARKER_FIELDS: ReadonlySet<string> = new Set(['element', 'reason']);
const DIAGNOSTIC_LOCATION_KINDS: ReadonlySet<string> = new Set([
	'profile-path',
	'dom-path',
	'source-ref'
]);

// ---------------------------------------------------------------------------
// Params schema validation
// ---------------------------------------------------------------------------

/**
 * Validate that a handler's published params schema is well-formed pure
 * data: an object whose values declare only the closed primitive types and
 * carry only `type`/`required`/`description`. Schemas containing functions
 * or any other shape are rejected, so a malformed schema can never smuggle
 * executable code through the `paramsSchema` channel.
 */
export function validateHandlerParamsSchema(
	schema: unknown
): HandlerValidationResult<HandlerParamsSchema> {
	try {
		return validateHandlerParamsSchemaUnchecked(schema);
	} catch {
		return fail('wrong-type');
	}
}

function validateHandlerParamsSchemaUnchecked(
	schema: unknown
): HandlerValidationResult<HandlerParamsSchema> {
	const record = asRecord(schema);
	if (record === undefined) {
		return fail('not-an-object');
	}
	const validated: Record<string, HandlerParamDefinition> = {};
	for (const name of Object.keys(record)) {
		const entry = asRecord(record[name]);
		if (entry === undefined) {
			return fail('not-an-object', name);
		}
		for (const key of Object.keys(entry)) {
			if (!PARAM_DEFINITION_FIELDS.has(key)) {
				return fail('undeclared-field', `${name}.${key}`);
			}
		}
		const type = entry['type'];
		if (typeof type !== 'string' || !PARAM_TYPES.has(type)) {
			return fail('unknown-type', `${name}.type`);
		}
		const paramType = type as HandlerParamType;
		const required = entry['required'];
		if (required !== undefined && typeof required !== 'boolean') {
			return fail('not-a-boolean', `${name}.required`);
		}
		const description = entry['description'];
		if (description !== undefined && typeof description !== 'string') {
			return fail('not-a-string', `${name}.description`);
		}
		const definition: HandlerParamDefinition = {
			type: paramType,
			...(required !== undefined ? { required } : {}),
			...(description !== undefined ? { description } : {})
		};
		validated[name] = Object.freeze(definition);
	}
	return { ok: true, value: Object.freeze(validated) };
}

// ---------------------------------------------------------------------------
// Params value validation
// ---------------------------------------------------------------------------

/**
 * Validate params supplied by a rule against the handler's published schema.
 *
 * The contract is closed on both sides: every supplied key must be declared
 * by the schema, every declared required key must be present, and every
 * value must be the declared primitive. Functions, objects, arrays, and any
 * other shape are rejected — remote rules can only pass data, never an
 * implementation (RFC-4201 acceptance).
 */
export function validateHandlerParams(
	schema: HandlerParamsSchema | undefined,
	values: unknown
): HandlerValidationResult<Record<string, string | number | boolean>> {
	try {
		return validateHandlerParamsUnchecked(schema, values);
	} catch {
		return fail('wrong-type');
	}
}

function validateHandlerParamsUnchecked(
	schema: HandlerParamsSchema | undefined,
	values: unknown
): HandlerValidationResult<Record<string, string | number | boolean>> {
	const schemaResult = validateHandlerParamsSchemaUnchecked(schema ?? {});
	if (!schemaResult.ok) return schemaResult;
	const declared = schemaResult.value;
	const record = asRecord(values);
	if (record === undefined) {
		return fail('not-an-object');
	}
	for (const key of Object.keys(record)) {
		if (!Object.prototype.hasOwnProperty.call(declared, key)) {
			return fail('undeclared-field', key);
		}
	}
	const validated: Record<string, string | number | boolean> = {};
	for (const name of Object.keys(declared)) {
		const definition = declared[name];
		if (definition === undefined) {
			continue;
		}
		const has = Object.prototype.hasOwnProperty.call(record, name);
		if (!has) {
			if (definition.required === true) {
				return fail('missing-required-field', name);
			}
			continue;
		}
		const raw: unknown = record[name];
		switch (definition.type) {
			case 'string':
				if (typeof raw !== 'string') {
					return fail('not-a-string', name);
				}
				validated[name] = raw;
				break;
			case 'number':
				if (typeof raw !== 'number') {
					return fail('not-finite-number', name);
				}
				if (!Number.isFinite(raw)) {
					return fail('not-finite-number', name);
				}
				validated[name] = raw;
				break;
			case 'boolean':
				if (typeof raw !== 'boolean') {
					return fail('not-a-boolean', name);
				}
				validated[name] = raw;
				break;
		}
	}
	return { ok: true, value: Object.freeze(validated) };
}

// ---------------------------------------------------------------------------
// Structural element check (no concrete DOM classes)
// ---------------------------------------------------------------------------

/**
 * Structural check against the narrow {@link DomElement} port shape. Only
 * the ABI-visible fields are inspected; no concrete DOM implementation is
 * referenced, so this stays DOM-free by construction.
 */
function isDomElementShape(value: unknown): value is DomElement {
	const record = asRecord(value);
	if (record === undefined) return false;
	if (record['nodeKind'] !== 'element') return false;
	if (typeof record['tagName'] !== 'string') return false;
	if (typeof record['textContent'] !== 'string') return false;
	const attributes = asRecord(record['attributes']);
	if (attributes === undefined) return false;
	if (!Array.isArray(record['childNodes'])) return false;
	const parent = record['parent'];
	if (parent !== null && parent !== undefined && !isDomElementShape(parent)) {
		return false;
	}
	return true;
}

// ---------------------------------------------------------------------------
// Result validation
// ---------------------------------------------------------------------------

/**
 * Validate one `HandlerResult` against the ABI (RFC-4201 Story B).
 *
 * Enforced invariants:
 * - the result is a plain object with only the declared fields;
 * - `changed` is a boolean and `status` is one of `applied`/`skipped`/
 *   `failed`;
 * - a `failed` result carries at least one diagnostic;
 * - every diagnostic validates against the diagnostic catalog (code, closed
 *   `details` schema) via `validateDiagnosticDetails`;
 * - every provenance input validates via `createCanonicalProvenanceEntry`;
 * - `profilePatch`, when present, is `{ nodeIds: string[] }` and nothing else;
 * - `protectedElements`, when present, holds only markers whose `reason` is
 *   in the closed ABI vocabulary and whose `element` matches the
 *   {@link DomElement} port shape.
 *
 * Total: rejects malformed, adversarial, or capability-carrying values;
 * never throws.
 */
export function validateHandlerResult(
	result: unknown,
	options?: { readonly stage?: HandlerStage }
): HandlerValidationResult<HandlerResult> {
	try {
		return validateHandlerResultUnchecked(result, options);
	} catch {
		return fail('wrong-type');
	}
}

function validateHandlerResultUnchecked(
	result: unknown,
	options?: { readonly stage?: HandlerStage }
): HandlerValidationResult<HandlerResult> {
	const record = asRecord(result);
	if (record === undefined) {
		return fail('not-an-object');
	}
	for (const key of Object.keys(record)) {
		if (!RESULT_FIELDS.has(key)) {
			return fail('undeclared-field', key);
		}
	}

	const changed = record['changed'];
	if (typeof changed !== 'boolean') {
		return fail('not-a-boolean', 'changed');
	}

	const status = record['status'];
	if (typeof status !== 'string' || !HANDLER_STATUSES.has(status)) {
		return fail('unknown-status', 'status');
	}

	const diagnostics: unknown = record['diagnostics'];
	if (!Array.isArray(diagnostics)) {
		return fail('wrong-type', 'diagnostics');
	}
	if (status === 'failed' && diagnostics.length === 0) {
		return fail('failed-without-diagnostics', 'diagnostics');
	}
	const validatedDiagnostics: DiagnosticRecord[] = [];
	for (let i = 0; i < diagnostics.length; i++) {
		const item: unknown = diagnostics[i];
		const diagnostic = asRecord(item);
		if (diagnostic === undefined) {
			return fail('invalid-diagnostic', 'diagnostics', i);
		}
		const code = diagnostic['code'];
		if (typeof code !== 'string') {
			return fail('invalid-diagnostic', 'diagnostics', i);
		}
		const detailsResult = validateDiagnosticDetails(code, diagnostic['details']);
		if (!detailsResult.ok) {
			return fail('invalid-diagnostic', 'diagnostics', i);
		}
		const locationResult = normalizeDiagnosticLocation(diagnostic['location']);
		if (!locationResult.ok) return fail('invalid-diagnostic', 'diagnostics', i);
		validatedDiagnostics.push(
			Object.freeze({
				code: code as DiagnosticCode,
				...(locationResult.value !== undefined
					? { location: locationResult.value }
				: {}),
				details: detailsResult.value
			})
		);
	}

	const provenance: unknown = record['provenance'];
	if (!Array.isArray(provenance)) {
		return fail('wrong-type', 'provenance');
	}
	const validatedProvenance: ProvenanceInput[] = [];
	for (let i = 0; i < provenance.length; i++) {
		const entry = createCanonicalProvenanceEntry(provenance[i]);
		if (!entry.ok) {
			return fail('invalid-provenance', 'provenance', i);
		}
		validatedProvenance.push(entry.value);
	}

	let profilePatch: HandlerProfilePatch | undefined;
	const rawPatch: unknown = record['profilePatch'];
	if (rawPatch !== undefined && options?.stage === 'recover') {
		return fail('undeclared-field', 'profilePatch');
	}
	if (rawPatch !== undefined) {
		const patch = asRecord(rawPatch);
		if (patch === undefined) {
			return fail('invalid-profile-patch', 'profilePatch');
		}
		for (const key of Object.keys(patch)) {
			if (!PROFILE_PATCH_FIELDS.has(key)) {
				return fail('invalid-profile-patch', 'profilePatch');
			}
		}
		const nodeIds: unknown = patch['nodeIds'];
		if (!Array.isArray(nodeIds) || nodeIds.some(id => typeof id !== 'string')) {
			return fail('invalid-profile-patch', 'profilePatch');
		}
		profilePatch = Object.freeze({
			nodeIds: Object.freeze([...nodeIds]) as readonly string[]
		});
	}

	const validatedProtected: HandlerProtectionMarker[] = [];
	const rawProtected: unknown = record['protectedElements'];
	if (rawProtected !== undefined) {
		if (!Array.isArray(rawProtected)) {
			return fail('wrong-type', 'protectedElements');
		}
		for (let i = 0; i < rawProtected.length; i++) {
			const marker = asRecord(rawProtected[i]);
			if (marker === undefined) {
				return fail('invalid-protection-marker', 'protectedElements', i);
			}
			for (const key of Object.keys(marker)) {
				if (!PROTECTION_MARKER_FIELDS.has(key)) {
					return fail('invalid-protection-marker', 'protectedElements', i);
				}
			}
			if (!isDomElementShape(marker['element'])) {
				return fail('invalid-protection-marker', 'protectedElements', i);
			}
			const reason = marker['reason'];
			if (typeof reason !== 'string' || !PROTECTION_REASONS.has(reason)) {
				return fail('invalid-protection-marker', 'protectedElements', i);
			}
			validatedProtected.push(
				createProtectionMarker(
					marker['element'],
					reason as HandlerProtectionMarker['reason']
				)
			);
		}
	}

	const validated: HandlerResult = Object.freeze({
		changed,
		status: status as HandlerStatus,
		diagnostics: Object.freeze(validatedDiagnostics),
		provenance: Object.freeze(validatedProvenance),
		...(profilePatch !== undefined ? { profilePatch } : {}),
		...(validatedProtected.length > 0
			? { protectedElements: Object.freeze(validatedProtected) }
			: {})
	});
	return { ok: true, value: validated };
}

function normalizeDiagnosticLocation(
	value: unknown
): HandlerValidationResult<DiagnosticLocation | undefined> {
	if (value === undefined) return { ok: true, value: undefined };
	const record = asRecord(value);
	if (record === undefined) return fail('invalid-diagnostic', 'location');
	for (const key of Object.keys(record)) {
		if (key !== 'kind' && key !== 'value') return fail('invalid-diagnostic', 'location');
	}
	const kind = record['kind'];
	const locationValue = record['value'];
	if (typeof kind !== 'string' || !DIAGNOSTIC_LOCATION_KINDS.has(kind)) {
		return fail('invalid-diagnostic', 'location.kind');
	}
	if (typeof locationValue !== 'string') return fail('invalid-diagnostic', 'location.value');
	return {
		ok: true,
		value: Object.freeze({
			kind: kind as DiagnosticLocation['kind'],
			value: locationValue.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 512)
		})
	};
}

/**
 * Convenience constructor for protection markers with the closed reason
 * vocabulary; callers cannot mint a marker with an out-of-ABI reason.
 */
export function createProtectionMarker(
	element: DomElement,
	reason: HandlerProtectionMarker['reason']
): HandlerProtectionMarker {
	return Object.freeze({ element, reason });
}
