/**
 * RFC-4303 Story A — runtime URL candidate index.
 *
 * Builds a frozen index over a `RuleCompileUnit` (or a raw validated rule
 * list) keyed by exact host, restricted `*.base` host-suffix patterns, and
 * path prefixes; `query(url)` narrows to a deterministically ordered
 * candidate list, each entry carrying explainable match evidence.
 *
 * Scope (Story A only — no DOM probes, no specificity formula, no excludes
 * application, no cache): the index is the cheap first stage that shrinks
 * the candidate set before Story B's DOM probes.
 *
 * Guarantees:
 * - Total and never-throwing: every rejection is a frozen `UrlIndexError`;
 *   accepted values are rebuilt as deeply frozen plain data (input objects
 *   are never stored by reference).
 * - Order-independent: results depend only on the rule *set*, never on the
 *   order rules were supplied in (candidates are sorted by priority desc,
 *   then rule id in code-unit order; evidence is sorted and deduplicated).
 * - DOM-free and network-free: pure string/Map operations only; queries
 *   never touch the DOM.
 * - Restricted pattern syntax: hostnames may be exact or carry exactly one
 *   leading `*.` wildcard (matching the base domain and any subdomain);
 *   path prefixes are literal (no wildcards). Ambiguous or dangerous
 *   expressions (inline wildcards, percent signs, empty labels, functions,
 *   unknown fields) are rejected at build time.
 *
 * No `any`, no type-escape assertions, no metaprogramming, no dynamic
 * imports.
 */

import {
	DOM_MATCH_FIELDS,
	HANDLER_REFERENCE_FIELDS,
	RULE_DEFINITION_FIELDS,
	RULE_MATCH_FIELDS,
	SELECTOR_ROLES,
	URL_MATCH_FIELDS
} from '../schema/contracts';
import { checkRulePackageCompatibility } from '../../compatibility/gate';
import { CURRENT_COMPATIBILITY_MANIFEST } from '../../compatibility/manifest';
import type { CompatibilityResult } from '../../compatibility/gate';
import type { CompatibilityManifest } from '../../compatibility/manifest';
import { createRuleDefinition } from '../schema/validate';
import type {
	DomMatch,
	RuleDefinition,
	RuleHandlerReference,
	RuleMatch,
	SelectorSet,
	UrlMatch
} from '../schema/contracts';
import type {
	UrlIndexBuildResult,
	UrlIndexError,
	UrlEvidenceKind,
	UrlMatchEvidence,
	UrlQuery,
	UrlRuleCandidate,
	UrlRuleIndex
} from './contracts';

// ---------------------------------------------------------------------------
// Internal normalized rule shape
// ---------------------------------------------------------------------------

interface IndexedRule {
	/** Rebuilt, deeply frozen rule data (never the caller's object). */
	readonly rule: RuleDefinition;
	readonly hash: string;
	readonly priority: number;
	readonly exactHosts: readonly string[];
	readonly suffixBases: readonly string[];
	readonly pathPrefixes: readonly string[] | undefined;
	/** True when the rule declares a URL axis at all (host or path). */
	readonly hasUrlAxis: boolean;
}

function err(reason: UrlIndexError['reason'], index?: number, id?: string, field?: string): UrlIndexError {
	return Object.freeze({
		reason,
		...(index !== undefined ? { index } : {}),
		...(id !== undefined ? { id } : {}),
		...(field !== undefined ? { field } : {})
	});
}

/** Host label charset for rule-side hostname patterns (mirrors parse-url.ts). */
const RULE_LABEL_RE = /^[a-z0-9_\u00A1-\uFFFF-]+$/u;

// ---------------------------------------------------------------------------
// Structural validation + rebuilding (never-throwing, no type assertions)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

/**
 * Narrow a plain object to `Record<string, unknown>` without casts is not
 * expressible without a structural check, so `asRecord` above performs the
 * single well-known shape check; everything below reads through `unknown`.
 */
type StringListResult =
	| { readonly ok: true; readonly value: readonly string[] }
	| { readonly ok: false; readonly error: UrlIndexError };

function stringList(value: unknown, field: string): StringListResult {
	if (!Array.isArray(value)) return { ok: false, error: err('invalid-match', undefined, undefined, field) };
	const out: string[] = [];
	for (let i = 0; i < value.length; i++) {
		const item: unknown = value[i];
		if (typeof item === 'function') {
			return { ok: false, error: err('function-value', undefined, undefined, `${field}[${i}]`) };
		}
		if (typeof item !== 'string' || item.length === 0) {
			return { ok: false, error: err('invalid-match', undefined, undefined, `${field}[${i}]`) };
		}
		out.push(item);
	}
	return { ok: true, value: Object.freeze(out) };
}

function isValidRuleHost(host: string): boolean {
	if (host.length === 0 || host.length > 253) return false;
	if (host.startsWith('.') || host.endsWith('.')) return false;
	if (host.includes('%')) return false;
	const labels = host.split('.');
	for (let i = 0; i < labels.length; i++) {
		const label = labels[i];
		if (label === undefined || label.length === 0 || label.length > 63) return false;
		if (!RULE_LABEL_RE.test(label)) return false;
	}
	return true;
}

type HostnamePattern =
	| { readonly kind: 'exact'; readonly host: string }
	| { readonly kind: 'suffix'; readonly base: string };

function normalizeHostname(raw: string): { readonly ok: true; readonly value: HostnamePattern } | { readonly ok: false } {
	const value = raw.toLowerCase();
	if (value.startsWith('*.')) {
		const base = value.slice(2);
		if (!isValidRuleHost(base)) return { ok: false };
		return { ok: true, value: { kind: 'suffix', base } };
	}
	if (value.includes('*')) return { ok: false };
	if (!isValidRuleHost(value)) return { ok: false };
	return { ok: true, value: { kind: 'exact', host: value } };
}

function validatePathPrefix(raw: string): boolean {
	if (!raw.startsWith('/') || raw.includes('?') || raw.includes('#') || raw.includes('*')) return false;
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return false;
	}
	return true;
}

/** Minimal selector check: non-empty single-line string (syntax is RFC-4302's job). */
function validateSelectorString(raw: string): boolean {
	return !raw.includes('\n') && !raw.includes('\r');
}

function validateRule(rule: unknown, index: number): { readonly ok: true; readonly value: IndexedRule } | { readonly ok: false; readonly error: UrlIndexError } {
	const record = asRecord(rule);
	if (record === undefined) return { ok: false, error: err('not-an-object', index) };
	for (const key of Object.keys(record)) {
		if (!RULE_DEFINITION_FIELDS.has(key)) return { ok: false, error: err('undeclared-field', index, undefined, key) };
		if (typeof record[key] === 'function') return { ok: false, error: err('function-value', index, undefined, key) };
	}
	const schemaResult = createRuleDefinition(rule);
	if (!schemaResult.ok) {
		return { ok: false, error: err('invalid-match', index, undefined, 'rule') };
	}

	const rawId: unknown = record['id'];
	if (typeof rawId !== 'string' || rawId.length === 0) return { ok: false, error: err('invalid-id', index) };

	const matchRecord = asRecord(record['match']);
	if (matchRecord === undefined) return { ok: false, error: err('invalid-match', index, rawId, 'match') };
	for (const key of Object.keys(matchRecord)) {
		if (!RULE_MATCH_FIELDS.has(key)) return { ok: false, error: err('undeclared-field', index, rawId, `match.${key}`) };
		if (typeof matchRecord[key] === 'function') return { ok: false, error: err('function-value', index, rawId, `match.${key}`) };
	}

	// --- URL axis -----------------------------------------------------------
	const exactHosts: string[] = [];
	const suffixBases: string[] = [];
	let pathPrefixes: readonly string[] | undefined;
	let hasUrlAxis = false;

	const urlRecord = asRecord(matchRecord['url']);
	if (urlRecord !== undefined) {
		for (const key of Object.keys(urlRecord)) {
			if (!URL_MATCH_FIELDS.has(key)) {
				return { ok: false, error: err('undeclared-field', index, rawId, `match.url.${key}`) };
			}
			if (typeof urlRecord[key] === 'function') {
				return { ok: false, error: err('function-value', index, rawId, `match.url.${key}`) };
			}
		}
		const rawHostnames: unknown = urlRecord['hostnames'];
		if (rawHostnames !== undefined) {
			const list = stringList(rawHostnames, 'match.url.hostnames');
			if (!list.ok) return { ok: false, error: list.error };
			for (const hostname of list.value) {
				const pattern = normalizeHostname(hostname);
				if (!pattern.ok) return { ok: false, error: err('invalid-hostname-pattern', index, rawId, 'match.url.hostnames') };
				hasUrlAxis = true;
				if (pattern.value.kind === 'exact') {
					if (!exactHosts.includes(pattern.value.host)) exactHosts.push(pattern.value.host);
				} else if (!suffixBases.includes(pattern.value.base)) {
					suffixBases.push(pattern.value.base);
				}
			}
		}
		const rawPrefixes: unknown = urlRecord['pathPrefixes'];
		if (rawPrefixes !== undefined) {
			const list = stringList(rawPrefixes, 'match.url.pathPrefixes');
			if (!list.ok) return { ok: false, error: list.error };
			for (const prefix of list.value) {
				if (!validatePathPrefix(prefix)) {
					return { ok: false, error: err('invalid-path-prefix', index, rawId, 'match.url.pathPrefixes') };
				}
			}
			pathPrefixes = list.value;
			hasUrlAxis = true;
		}
	}

	// --- DOM axis (data only; probing is Story B) ---------------------------
	let dom: DomMatch | undefined;
	const domRecord = asRecord(matchRecord['dom']);
	if (domRecord !== undefined) {
		for (const key of Object.keys(domRecord)) {
			if (!DOM_MATCH_FIELDS.has(key)) {
				return { ok: false, error: err('undeclared-field', index, rawId, `match.dom.${key}`) };
			}
			if (typeof domRecord[key] === 'function') {
				return { ok: false, error: err('function-value', index, rawId, `match.dom.${key}`) };
			}
		}
		let requiredSelectors: readonly string[] | undefined;
		let forbiddenSelectors: readonly string[] | undefined;
		const rawRequired: unknown = domRecord['requiredSelectors'];
		if (rawRequired !== undefined) {
			const list = stringList(rawRequired, 'match.dom.requiredSelectors');
			if (!list.ok) return { ok: false, error: list.error };
			for (const selector of list.value) {
				if (!validateSelectorString(selector)) return { ok: false, error: err('invalid-selector', index, rawId, 'match.dom.requiredSelectors') };
			}
			requiredSelectors = list.value;
		}
		const rawForbidden: unknown = domRecord['forbiddenSelectors'];
		if (rawForbidden !== undefined) {
			const list = stringList(rawForbidden, 'match.dom.forbiddenSelectors');
			if (!list.ok) return { ok: false, error: list.error };
			for (const selector of list.value) {
				if (!validateSelectorString(selector)) return { ok: false, error: err('invalid-selector', index, rawId, 'match.dom.forbiddenSelectors') };
			}
			forbiddenSelectors = list.value;
		}
		dom = Object.freeze({
			...(requiredSelectors !== undefined ? { requiredSelectors } : {}),
			...(forbiddenSelectors !== undefined ? { forbiddenSelectors } : {})
		});
	}

	// --- Selectors -----------------------------------------------------------
	let selectors: SelectorSet | undefined;
	const selectorsRecord = asRecord(record['selectors']);
	if (selectorsRecord !== undefined) {
		let content: readonly string[] | undefined;
		let removeExact: readonly string[] | undefined;
		let removePartial: readonly string[] | undefined;
		for (const role of Object.keys(selectorsRecord)) {
			if (!SELECTOR_ROLES.has(role)) {
				return { ok: false, error: err('undeclared-field', index, rawId, `selectors.${role}`) };
			}
			if (typeof selectorsRecord[role] === 'function') {
				return { ok: false, error: err('function-value', index, rawId, `selectors.${role}`) };
			}
			const list = stringList(selectorsRecord[role], `selectors.${role}`);
			if (!list.ok) return { ok: false, error: list.error };
			for (const selector of list.value) {
				if (!validateSelectorString(selector)) return { ok: false, error: err('invalid-selector', index, rawId, `selectors.${role}`) };
			}
			if (role === 'content') content = list.value;
			else if (role === 'removeExact') removeExact = list.value;
			else removePartial = list.value;
		}
		selectors = Object.freeze({
			...(content !== undefined ? { content } : {}),
			...(removeExact !== undefined ? { removeExact } : {}),
			...(removePartial !== undefined ? { removePartial } : {})
		});
	}

	// --- Handler reference ---------------------------------------------------
	let handler: RuleHandlerReference | undefined;
	let paramsValue: Readonly<Record<string, string | number | boolean>> | undefined;
	const handlerRecord = asRecord(record['handler']);
	if (handlerRecord !== undefined) {
		for (const key of Object.keys(handlerRecord)) {
			if (!HANDLER_REFERENCE_FIELDS.has(key)) {
				return { ok: false, error: err('undeclared-field', index, rawId, `handler.${key}`) };
			}
			if (typeof handlerRecord[key] === 'function') {
				return { ok: false, error: err('function-value', index, rawId, `handler.${key}`) };
			}
		}
		const handlerId: unknown = handlerRecord['id'];
		const handlerVersion: unknown = handlerRecord['version'];
		if (typeof handlerId !== 'string' || handlerId.length === 0 || typeof handlerVersion !== 'string' || handlerVersion.length === 0) {
			return { ok: false, error: err('invalid-handler-reference', index, rawId, 'handler') };
		}
		const rawParams: unknown = handlerRecord['params'];
		if (rawParams !== undefined) {
			const paramsRecord = asRecord(rawParams);
			if (paramsRecord === undefined) {
				return { ok: false, error: err('invalid-handler-reference', index, rawId, 'handler.params') };
			}
			const params: Record<string, string | number | boolean> = {};
			for (const key of Object.keys(paramsRecord)) {
				const v: unknown = paramsRecord[key];
				if (typeof v === 'function') {
					return { ok: false, error: err('function-value', index, rawId, `handler.params.${key}`) };
				}
				if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
					return { ok: false, error: err('invalid-handler-reference', index, rawId, `handler.params.${key}`) };
				}
				params[key] = v;
			}
			paramsValue = Object.freeze(params);
		}
		handler = Object.freeze({
			id: handlerId,
			version: handlerVersion,
			...(paramsValue !== undefined ? { params: paramsValue } : {})
		});
	}

	let priority = 0;
	const rawPriority: unknown = record['priority'];
	if (rawPriority !== undefined) {
		if (typeof rawPriority !== 'number' || !Number.isFinite(rawPriority)) {
			return { ok: false, error: err('invalid-priority', index, rawId, 'priority') };
		}
		priority = rawPriority;
	}

	let excludes: readonly string[] | undefined;
	if (record['excludes'] !== undefined) {
		const list = stringList(record['excludes'], 'excludes');
		if (!list.ok) return { ok: false, error: list.error };
		excludes = list.value;
	}

	const url: UrlMatch | undefined =
		exactHosts.length > 0 || suffixBases.length > 0 || pathPrefixes !== undefined
			? Object.freeze({
					...(exactHosts.length > 0 ? { hostnames: Object.freeze(exactHosts) } : {}),
					...(pathPrefixes !== undefined ? { pathPrefixes } : {})
				})
			: undefined;

	const match: RuleMatch = Object.freeze({
		...(url !== undefined ? { url } : {}),
		...(dom !== undefined ? { dom } : {})
	});

	const rebuilt: RuleDefinition = Object.freeze({
		id: rawId,
		match,
		...(selectors !== undefined ? { selectors } : {}),
		...(handler !== undefined ? { handler } : {}),
		...(priority !== 0 ? { priority } : {}),
		...(excludes !== undefined ? { excludes } : {})
	});

	return {
		ok: true,
		value: {
			rule: rebuilt,
			hash: '',
			priority,
			exactHosts: Object.freeze(exactHosts),
			suffixBases: Object.freeze(suffixBases),
			pathPrefixes,
			hasUrlAxis
		}
	};
}

// ---------------------------------------------------------------------------
// Path prefix matching (segment boundary)
// ---------------------------------------------------------------------------

function pathMatchesPrefix(path: string, prefix: string): boolean {
	if (prefix === '/') return true;
	if (path === prefix) return true;
	if (prefix.endsWith('/')) return path.startsWith(prefix);
	return path.startsWith(prefix) && (path.length === prefix.length || path.charAt(prefix.length) === '/');
}

// ---------------------------------------------------------------------------
// Index construction and query
// ---------------------------------------------------------------------------

interface IndexMaps {
	readonly exactHost: ReadonlyMap<string, readonly IndexedRule[]>;
	readonly suffixHost: ReadonlyMap<string, readonly IndexedRule[]>;
	/** Rules with only path prefixes — candidates on any host, narrowed by path. */
	readonly pathAny: readonly IndexedRule[];
	/** Rules with no URL axis (dom-only) — always URL candidates. */
	readonly urlAny: readonly IndexedRule[];
}

function buildMaps(indexed: readonly IndexedRule[]): IndexMaps {
	const exactHost = new Map<string, IndexedRule[]>();
	const suffixHost = new Map<string, IndexedRule[]>();
	const pathAny: IndexedRule[] = [];
	const urlAny: IndexedRule[] = [];
	for (const rule of indexed) {
		if (!rule.hasUrlAxis) {
			urlAny.push(rule);
			continue;
		}
		if (rule.exactHosts.length === 0 && rule.suffixBases.length === 0) {
			pathAny.push(rule);
			continue;
		}
		for (const host of rule.exactHosts) {
			const bucket = exactHost.get(host);
			if (bucket === undefined) exactHost.set(host, [rule]);
			else bucket.push(rule);
		}
		for (const base of rule.suffixBases) {
			const bucket = suffixHost.get(base);
			if (bucket === undefined) suffixHost.set(base, [rule]);
			else bucket.push(rule);
		}
	}
	return { exactHost, suffixHost, pathAny, urlAny };
}

function evidenceKindRank(kind: UrlEvidenceKind): number {
	switch (kind) {
		case 'hostname-exact':
			return 0;
		case 'hostname-suffix':
			return 1;
		case 'path-prefix':
			return 2;
		case 'url-any':
			return 3;
	}
}

function sortEvidence(evidence: readonly UrlMatchEvidence[]): readonly UrlMatchEvidence[] {
	return [...evidence].sort((a, b) => {
		const byKind = evidenceKindRank(a.kind) - evidenceKindRank(b.kind);
		if (byKind !== 0) return byKind;
		return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
	});
}

function frozenEvidence(kind: UrlEvidenceKind, value: string): UrlMatchEvidence {
	return Object.freeze({ kind, value });
}

interface WorkingCandidate {
	readonly rule: IndexedRule;
	readonly evidence: UrlMatchEvidence[];
}

function buildIndex(indexed: readonly IndexedRule[]): UrlRuleIndex {
	const maps = buildMaps(indexed);

	const query = (queryInput: UrlQuery): readonly UrlRuleCandidate[] => {
		const host = typeof queryInput.host === 'string' ? queryInput.host.toLowerCase() : '';
		const path = typeof queryInput.path === 'string' && queryInput.path.startsWith('/') ? queryInput.path : '/';

		// Collect candidates by rule id, merging evidence.
		const byId = new Map<string, WorkingCandidate>();
		const admit = (rule: IndexedRule, evidence: UrlMatchEvidence): void => {
			const existing = byId.get(rule.rule.id);
			if (existing === undefined) {
				byId.set(rule.rule.id, { rule, evidence: [evidence] });
				return;
			}
			if (!existing.evidence.some((e) => e.kind === evidence.kind && e.value === evidence.value)) {
				existing.evidence.push(evidence);
			}
		};
		const admitWithPath = (rule: IndexedRule, base: UrlMatchEvidence | undefined): void => {
			const prefixes = rule.pathPrefixes;
			if (prefixes === undefined) {
				if (base !== undefined) admit(rule, base);
				return;
			}
			for (const prefix of prefixes) {
				if (pathMatchesPrefix(path, prefix)) {
					if (base !== undefined) admit(rule, base);
					admit(rule, frozenEvidence('path-prefix', prefix));
					return;
				}
			}
			// Host axis matched (or was absent) but the path axis did not.
		};

		for (const rule of maps.urlAny) admit(rule, frozenEvidence('url-any', ''));
		for (const rule of maps.pathAny) admitWithPath(rule, undefined);
		const exactBucket = maps.exactHost.get(host);
		if (exactBucket !== undefined) {
			for (const rule of exactBucket) {
				admitWithPath(rule, frozenEvidence('hostname-exact', host));
			}
		}
		// Walk suffix bases by dropping leading labels of the host, including
		// the bare host itself (a `*.base` matches `base` and any subdomain):
		// a.b.example.com -> a.b.example.com, b.example.com, example.com, com
		let rest = host;
		while (true) {
			const bucket = maps.suffixHost.get(rest);
			if (bucket !== undefined) {
				for (const rule of bucket) {
					admitWithPath(rule, frozenEvidence('hostname-suffix', `*.${rest}`));
				}
			}
			const dot = rest.indexOf('.');
			if (dot === -1) break;
			rest = rest.slice(dot + 1);
		}

		const candidates: UrlRuleCandidate[] = [];
		for (const entry of byId.values()) {
			candidates.push(
				Object.freeze({
					rule: entry.rule.rule,
					hash: entry.rule.hash,
					priority: entry.rule.priority,
					evidence: Object.freeze(sortEvidence(entry.evidence))
				})
			);
		}

		candidates.sort((a, b) => {
			if (a.priority !== b.priority) return b.priority - a.priority;
			return a.rule.id < b.rule.id ? -1 : a.rule.id > b.rule.id ? 1 : 0;
		});
		return Object.freeze(candidates);
	};

	return Object.freeze({ size: indexed.length, query });
}

// ---------------------------------------------------------------------------
// Public builders
// ---------------------------------------------------------------------------

const COMPILE_UNIT_FIELDS: ReadonlySet<string> = new Set([
	'compilerAbi',
	'engineAbi',
	'packageId',
	'packageVersion',
	'engineRange',
	'rules',
	'hash'
]);

/**
 * Build a URL candidate index from a compiled rule unit. Structural checks
 * still run (defense in depth: the unit may come from remote packaging),
 * so a malformed unit yields a frozen error instead of an unsafe index.
 * Never throws.
 */
export function buildUrlRuleIndexFromUnit(
	unit: unknown,
	compatibilityManifest: CompatibilityManifest = CURRENT_COMPATIBILITY_MANIFEST,
): UrlIndexBuildResult {
	const record = asRecord(unit);
	if (record === undefined) return { ok: false, error: err('invalid-unit') };
	for (const key of Object.keys(record)) {
		if (!COMPILE_UNIT_FIELDS.has(key)) return { ok: false, error: err('undeclared-field', undefined, undefined, key) };
		if (typeof record[key] === 'function') return { ok: false, error: err('function-value', undefined, undefined, key) };
	}
	let compatibility: CompatibilityResult;
	try {
		compatibility = checkRulePackageCompatibility(
			{
				handlerAbi: CURRENT_COMPATIBILITY_MANIFEST.handlerAbi,
				ruleCompilerAbi: record['compilerAbi'],
				ruleEngineAbi: record['engineAbi'],
			},
			compatibilityManifest,
		);
	} catch {
		return { ok: false, error: err('invalid-unit', undefined, undefined, 'compatibilityManifest') };
	}
	if (compatibility.status !== 'compatible') {
		const field =
			compatibility.error.code === 'handler-abi-mismatch'
				? 'handlerAbi'
				: 'compilerAbi/engineAbi';
		return { ok: false, error: err('abi-mismatch', undefined, undefined, field) };
	}
	const rawRules: unknown = record['rules'];
	if (!Array.isArray(rawRules)) return { ok: false, error: err('invalid-unit', undefined, undefined, 'rules') };

	const indexed: IndexedRule[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < rawRules.length; i++) {
		const entryRecord = asRecord(rawRules[i]);
		if (entryRecord === undefined) return { ok: false, error: err('not-an-object', i) };
		for (const key of Object.keys(entryRecord)) {
			if (key !== 'rule' && key !== 'hash') {
				return { ok: false, error: err('undeclared-field', i, undefined, key) };
			}
			if (typeof entryRecord[key] === 'function') {
				return { ok: false, error: err('function-value', i, undefined, key) };
			}
		}
		const hash: unknown = entryRecord['hash'];
		if (typeof hash !== 'string') return { ok: false, error: err('invalid-unit', i, undefined, 'hash') };
		const validated = validateRule(entryRecord['rule'], i);
		if (!validated.ok) return { ok: false, error: validated.error };
		const id = validated.value.rule.id;
		if (seen.has(id)) return { ok: false, error: err('duplicate-id', i, id) };
		seen.add(id);
		indexed.push({ ...validated.value, hash });
	}
	return { ok: true, value: buildIndex(indexed) };
}

/**
 * Build a URL candidate index from a raw rule list (rules that already
 * passed schema validation elsewhere). The same structural checks apply;
 * duplicate ids are rejected. Never throws.
 */
export function buildUrlRuleIndex(rules: unknown): UrlIndexBuildResult {
	if (!Array.isArray(rules)) return { ok: false, error: err('invalid-unit') };
	const indexed: IndexedRule[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < rules.length; i++) {
		const validated = validateRule(rules[i], i);
		if (!validated.ok) return { ok: false, error: validated.error };
		const id = validated.value.rule.id;
		if (seen.has(id)) return { ok: false, error: err('duplicate-id', i, id) };
		seen.add(id);
		indexed.push(validated.value);
	}
	return { ok: true, value: buildIndex(indexed) };
}
