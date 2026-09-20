/**
 * RFC-4301 Story A — runtime constructor/validation for RuleDefinition.
 *
 * Total, never-throwing validation of (possibly remote) rule-shaped input
 * from `unknown`: shape checking with unknown-field rejection (typos must
 * never silently take effect), function/expression rejection (rules are
 * data), and freezing of the accepted result. This is deliberately *not*
 * the full parser: selector syntax checks, handler reference resolution
 * against the registry, duplicate-id detection, and canonical serialization
 * are RFC-4301 Story C / RFC-4302.
 *
 * Module constraints:
 * - Pure and DOM-free; no imports besides this schema's pure contracts.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports. Values are inspected structurally; rejected values are never
 *   evaluated in any way.
 * - All emitted errors are frozen plain data; the constructor never throws.
 */

import {
	DOM_MATCH_FIELDS,
	HANDLER_REFERENCE_FIELDS,
	RULE_DEFINITION_FIELDS,
	RULE_MATCH_FIELDS,
	SELECTOR_ROLES,
	URL_MATCH_FIELDS
} from './contracts';
import type {
	DomMatch,
	RuleDefinition,
	RuleHandlerReference,
	RuleMatch,
	SelectorSet,
	UrlMatch
} from './contracts';

// ---------------------------------------------------------------------------
// Error shape
// ---------------------------------------------------------------------------

/** Why a rule-shaped input was rejected. */
export type RuleSchemaReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'not-a-string'
	| 'not-a-string-list'
	| 'not-a-finite-number'
	| 'not-a-boolean'
	| 'not-a-params-object'
	| 'empty-id'
	| 'invalid-id-format'
	| 'missing-match'
	| 'empty-match'
	| 'invalid-path-prefix'
	| 'missing-handler-field';

/** One frozen validation error; `field` names the offender when known. */
export interface RuleSchemaError {
	readonly reason: RuleSchemaReason;
	readonly field?: string;
}

/** Discriminated result shared by this module's validators. */
export type RuleSchemaResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: RuleSchemaError };

function fail(reason: RuleSchemaReason, field?: string): { ok: false; error: RuleSchemaError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {})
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

/** Reject any present field outside `allowed` (unknown-field rejection). */
function rejectUnknownFields(
	record: Record<string, unknown>,
	allowed: ReadonlySet<string>,
	fieldPrefix: string
): RuleSchemaError | undefined {
	for (const key of Object.keys(record)) {
		if (!allowed.has(key)) {
			return fail('undeclared-field', `${fieldPrefix}${key}`).error;
		}
	}
	return undefined;
}

/** Validate a list of plain non-empty strings. */
function validateStringList(
	value: unknown,
	field: string
): RuleSchemaResult<readonly string[]> {
	if (!Array.isArray(value)) {
		return fail('not-a-string-list', field);
	}
	for (let i = 0; i < value.length; i++) {
		const item: unknown = value[i];
		if (typeof item !== 'string' || item === '') {
			return fail('not-a-string-list', `${field}[${i}]`);
		}
	}
	return { ok: true, value: Object.freeze([...value]) };
}

/** `namespace.name` id format shared by rules and handlers. */
const ID_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

// ---------------------------------------------------------------------------
// Match axes
// ---------------------------------------------------------------------------

function validateUrlMatch(value: unknown): RuleSchemaResult<UrlMatch> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-an-object', 'match.url');
	}
	const unknown = rejectUnknownFields(record, URL_MATCH_FIELDS, 'match.url.');
	if (unknown !== undefined) return { ok: false, error: unknown };

	let urlMatch: UrlMatch = Object.freeze({});
	const hostnames = record['hostnames'];
	if (hostnames !== undefined) {
		const result = validateStringList(hostnames, 'match.url.hostnames');
		if (!result.ok) return result;
		urlMatch = Object.freeze({ ...urlMatch, hostnames: result.value });
	}
	const pathPrefixes = record['pathPrefixes'];
	if (pathPrefixes !== undefined) {
		const result = validateStringList(pathPrefixes, 'match.url.pathPrefixes');
		if (!result.ok) return result;
		for (let i = 0; i < result.value.length; i++) {
			const prefix = result.value[i];
			if (prefix === undefined || !prefix.startsWith('/')) {
				return fail('invalid-path-prefix', `match.url.pathPrefixes[${i}]`);
			}
		}
		urlMatch = Object.freeze({ ...urlMatch, pathPrefixes: result.value });
	}
	if (Object.keys(urlMatch).length === 0) {
		return fail('empty-match', 'match.url');
	}
	return { ok: true, value: urlMatch };
}

function validateDomMatch(value: unknown): RuleSchemaResult<DomMatch> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-an-object', 'match.dom');
	}
	const unknown = rejectUnknownFields(record, DOM_MATCH_FIELDS, 'match.dom.');
	if (unknown !== undefined) return { ok: false, error: unknown };

	let domMatch: DomMatch = Object.freeze({});
	const required = record['requiredSelectors'];
	if (required !== undefined) {
		const result = validateStringList(required, 'match.dom.requiredSelectors');
		if (!result.ok) return result;
		domMatch = Object.freeze({ ...domMatch, requiredSelectors: result.value });
	}
	const forbidden = record['forbiddenSelectors'];
	if (forbidden !== undefined) {
		const result = validateStringList(forbidden, 'match.dom.forbiddenSelectors');
		if (!result.ok) return result;
		domMatch = Object.freeze({ ...domMatch, forbiddenSelectors: result.value });
	}
	if (Object.keys(domMatch).length === 0) {
		return fail('empty-match', 'match.dom');
	}
	return { ok: true, value: domMatch };
}

function validateMatch(value: unknown): RuleSchemaResult<RuleMatch> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-an-object', 'match');
	}
	const unknown = rejectUnknownFields(record, RULE_MATCH_FIELDS, 'match.');
	if (unknown !== undefined) return { ok: false, error: unknown };

	let url: UrlMatch | undefined;
	const rawUrl = record['url'];
	if (rawUrl !== undefined) {
		const result = validateUrlMatch(rawUrl);
		if (!result.ok) return result;
		url = result.value;
	}
	let dom: DomMatch | undefined;
	const rawDom = record['dom'];
	if (rawDom !== undefined) {
		const result = validateDomMatch(rawDom);
		if (!result.ok) return result;
		dom = result.value;
	}
	if (url === undefined && dom === undefined) {
		return fail('empty-match', 'match');
	}
	return {
		ok: true,
		value: Object.freeze({
			...(url !== undefined ? { url } : {}),
			...(dom !== undefined ? { dom } : {})
		})
	};
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

function validateSelectorSet(value: unknown): RuleSchemaResult<SelectorSet> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-an-object', 'selectors');
	}
	const unknown = rejectUnknownFields(record, SELECTOR_ROLES, 'selectors.');
	if (unknown !== undefined) return { ok: false, error: unknown };

	let selectorSet: SelectorSet = Object.freeze({});
	for (const role of Object.keys(record)) {
		const result = validateStringList(record[role], `selectors.${role}`);
		if (!result.ok) return result;
		selectorSet = Object.freeze({ ...selectorSet, [role]: result.value });
	}
	return { ok: true, value: selectorSet };
}

// ---------------------------------------------------------------------------
// Handler reference
// ---------------------------------------------------------------------------

/**
 * Validate a handler reference's `params` as data-only values. This checks
 * shape (plain object of closed-set primitives) — full validation against
 * the referenced handler's published schema happens in the registry
 * (RFC-4202/4302).
 */
function validateHandlerParams(value: unknown): RuleSchemaResult<Readonly<Record<string, string | number | boolean>>> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-a-params-object', 'handler.params');
	}
	const validated: Record<string, string | number | boolean> = {};
	for (const key of Object.keys(record)) {
		const raw: unknown = record[key];
		switch (typeof raw) {
			case 'string':
			case 'boolean':
				Object.defineProperty(validated, key, {
					configurable: true,
					enumerable: true,
					value: raw,
					writable: true
				});
				break;
			case 'number':
				if (!Number.isFinite(raw)) {
					return fail('not-a-finite-number', `handler.params.${key}`);
				}
				Object.defineProperty(validated, key, {
					configurable: true,
					enumerable: true,
					value: raw,
					writable: true
				});
				break;
			default:
				return fail('not-a-params-object', `handler.params.${key}`);
		}
	}
	return { ok: true, value: Object.freeze(validated) };
}

function validateHandlerReference(value: unknown): RuleSchemaResult<RuleHandlerReference> {
	const record = asRecord(value);
	if (record === undefined) {
		return fail('not-an-object', 'handler');
	}
	const unknown = rejectUnknownFields(record, HANDLER_REFERENCE_FIELDS, 'handler.');
	if (unknown !== undefined) return { ok: false, error: unknown };

	const id = record['id'];
	if (typeof id !== 'string' || id === '') {
		return fail('missing-handler-field', 'handler.id');
	}
	const version = record['version'];
	if (typeof version !== 'string' || version === '') {
		return fail('missing-handler-field', 'handler.version');
	}
	let params: Readonly<Record<string, string | number | boolean>> | undefined;
	const rawParams = record['params'];
	if (rawParams !== undefined) {
		const result = validateHandlerParams(rawParams);
		if (!result.ok) return result;
		params = result.value;
	}
	return {
		ok: true,
		value: Object.freeze({
			id,
			version,
			...(params !== undefined ? { params } : {})
		})
	};
}

// ---------------------------------------------------------------------------
// Rule definition constructor
// ---------------------------------------------------------------------------

/**
 * Construct a frozen {@link RuleDefinition} from `unknown` input, rejecting:
 * - any unknown field anywhere (typos never silently take effect);
 * - any function, object, or other non-data value in a data slot (rules can
 *   never carry executable code);
 * - rules without an `id`, without a `match`, or with an empty match;
 * - handler references without both `id` and `version`.
 *
 * Never throws; check `ok` before reading `value`.
 */
export function createRuleDefinition(input: unknown): RuleSchemaResult<RuleDefinition> {
	try {
		return createRuleDefinitionUnchecked(input);
	} catch {
		return fail('not-an-object');
	}
}

function createRuleDefinitionUnchecked(input: unknown): RuleSchemaResult<RuleDefinition> {
	const record = asRecord(input);
	if (record === undefined) {
		return fail('not-an-object');
	}
	const unknown = rejectUnknownFields(record, RULE_DEFINITION_FIELDS, '');
	if (unknown !== undefined) return { ok: false, error: unknown };

	if (record['match'] === undefined) {
		return fail('missing-match', 'match');
	}

	const id = record['id'];
	if (typeof id !== 'string') {
		return fail('not-a-string', 'id');
	}
	if (id === '') {
		return fail('empty-id', 'id');
	}
	if (!ID_PATTERN.test(id)) {
		return fail('invalid-id-format', 'id');
	}

	const matchResult = validateMatch(record['match']);
	if (!matchResult.ok) return matchResult;

	let selectors: SelectorSet | undefined;
	const rawSelectors = record['selectors'];
	if (rawSelectors !== undefined) {
		const result = validateSelectorSet(rawSelectors);
		if (!result.ok) return result;
		selectors = result.value;
	}

	let handler: RuleHandlerReference | undefined;
	const rawHandler = record['handler'];
	if (rawHandler !== undefined) {
		const result = validateHandlerReference(rawHandler);
		if (!result.ok) return result;
		handler = result.value;
	}

	let priority: number | undefined;
	const rawPriority = record['priority'];
	if (rawPriority !== undefined) {
		if (typeof rawPriority !== 'number' || !Number.isInteger(rawPriority)) {
			return fail('not-a-finite-number', 'priority');
		}
		priority = rawPriority;
	}

	let excludes: readonly string[] | undefined;
	const rawExcludes = record['excludes'];
	if (rawExcludes !== undefined) {
		const result = validateStringList(rawExcludes, 'excludes');
		if (!result.ok) return result;
		excludes = result.value;
	}

	const definition: RuleDefinition = Object.freeze({
		id,
		match: matchResult.value,
		...(selectors !== undefined ? { selectors } : {}),
		...(handler !== undefined ? { handler } : {}),
		...(priority !== undefined ? { priority } : {}),
		...(excludes !== undefined ? { excludes } : {})
	});
	return { ok: true, value: definition };
}
