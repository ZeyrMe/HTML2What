/**
 * RFC-4303 Story C — runtime rule-index cache implementation.
 *
 * A small, bounded, DOM-free cache for `evaluateRuleCandidates` outcomes.
 *
 * Cache key = (compiled rules hash, effective URL host+path, document
 * identity). Document identity is resolved through a module-level WeakMap
 * that hands each document object a stable monotonically increasing
 * integer; the cache never stores the document, never calls any document
 * API, and uses no host globals (`URL`, `crypto`, `node:crypto`, network).
 * Different Document objects therefore always produce different keys and
 * can never share DOM hits.
 *
 * Invalidation semantics:
 * - Hit requires *all three* key components to match exactly.
 * - Any component change is a miss with a structured axis reason
 *   (`rules-hash-changed` / `url-changed` / `document-changed`) whenever an
 *   entry matching the other two components exists, else `empty`.
 * - `invalidate(key)` drops one entry; `invalidate()` drops all; explicit
 *   invalidation is never required for correctness — key mismatch is
 *   sufficient — but is provided for observability.
 *
 * Values are deep-copied then deep-frozen on store; hits return the frozen
 * copy, so neither the caller nor later mutations can corrupt the cache.
 * Every method is total and never-throwing: hostile objects (proxies whose
 * traps throw, throwing accessors, revoked proxies) are collapsed into the
 * existing structured failure results rather than propagating exceptions.
 *
 * No `any`, no type-escape assertions, no metaprogramming, no dynamic
 * imports.
 */

import type { DomIndexValue } from './dom-probe-contracts';
import type {
	CacheCreateResult,
	CacheInvalidateResult,
	CacheKeyResult,
	CacheLookupResult,
	CacheStoreResult,
	DocumentIdResult,
	RuleIndexCache,
	RuleIndexCacheKey,
	RuleIndexCacheStats
} from './rule-index-cache-contracts';
import { RULE_INDEX_CACHE_DEFAULT_CAPACITY } from './rule-index-cache-contracts';

// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------

/**
 * Run `fn`, collapsing any host/proxy exception into a sentinel. Used at
 * every boundary where caller-supplied objects are inspected; guarantees
 * the never-throw contract without metaprogramming.
 */
function attempt<T>(fn: () => T, fallback: T): T {
	try {
		return fn();
	} catch {
		return fallback;
	}
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null) return undefined;
	// `Array.isArray` throws on revoked proxies; treat that as non-record.
	if (attempt(() => Array.isArray(value), true)) return undefined;
	return value as Record<string, unknown>;
}

interface CloneOk {
	readonly ok: true;
	readonly value: unknown;
}
type CloneResult = CloneOk | { readonly ok: false };

/** Deep structural copy + deep freeze (plain data only; cycles rejected). */
function cloneFrozen(value: unknown, depth: number): CloneResult {
	// Hostile proxies, throwing accessors, or revoked proxies must surface
	// as a structured rejection (`invalid-value`), never as an exception.
	return attempt<CloneResult>(
		() => cloneFrozenInner(value, depth),
		{ ok: false }
	);
}

function cloneFrozenInner(value: unknown, depth: number): CloneResult {
	if (depth > 16) return { ok: false };
	// Only plain data may be cached: functions, symbols, and bigints are not
	// cloneable plain data; non-finite numbers are never legal counters.
	if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
		return { ok: false };
	}
	if (typeof value === 'number' && !Number.isFinite(value)) return { ok: false };
	if (typeof value !== 'object' || value === null) return { ok: true, value };
	if (Array.isArray(value)) {
		const items: unknown[] = [];
		for (const item of value) {
			const cloned = cloneFrozenInner(item, depth + 1);
			if (!cloned.ok) return cloned;
			items.push(cloned.value);
		}
		return { ok: true, value: Object.freeze(items) };
	}
	const record = asRecord(value);
	if (record === undefined) return { ok: false };
	// Only plain objects (or null-prototype objects) may be cached; exotic
	// objects (Date, Map, class instances, …) are not plain data.
	const proto: unknown = Object.getPrototypeOf(record);
	if (proto !== Object.prototype && proto !== null) return { ok: false };
	const copy: Record<string, unknown> = {};
	// Any exception from `Object.keys` or a property read (throwing getter,
	// revoked proxy) propagates to `cloneFrozen`'s `attempt` and collapses to
	// a structured `invalid-value` — never silently accepted as `[]` or
	// `undefined`, which would be indistinguishable from legal plain data.
	const keys = Object.keys(record);
	for (const key of keys) {
		const cloned = cloneFrozenInner(record[key], depth + 1);
		if (!cloned.ok) return cloned;
		copy[key] = cloned.value;
	}
	return { ok: true, value: Object.freeze(copy) };
}

// ---------------------------------------------------------------------------
// Document identity (opaque object identity via WeakMap; never retained)
// ---------------------------------------------------------------------------

const documentIds = new WeakMap<object, number>();
let nextDocumentId = 1;

/**
 * Resolve the stable identity integer of one document object. Pure with
 * respect to observable behavior: same object → same id, forever; distinct
 * objects → distinct ids. Never retains the document (WeakMap keys are
 * weak). Never throws.
 */
export function resolveDocumentId(document: unknown): DocumentIdResult {
	const record = asRecord(document);
	if (record === undefined) return { ok: false, error: Object.freeze({ reason: 'invalid-document' }) };
	const existing = attempt<number | undefined>(() => documentIds.get(record), undefined);
	if (existing !== undefined) return { ok: true, value: existing };
	const id = nextDocumentId;
	nextDocumentId += 1;
	attempt(() => documentIds.set(record, id), undefined);
	return { ok: true, value: id };
}

// ---------------------------------------------------------------------------
// Key / value validation
// ---------------------------------------------------------------------------

const MAX_HASH_LENGTH = 256;
const MAX_HOST_LENGTH = 1024;
const MAX_PATH_LENGTH = 4096;

function acceptKey(key: unknown): { readonly ok: true; readonly value: RuleIndexCacheKey } | { readonly ok: false } {
	const record = asRecord(key);
	if (record === undefined) return { ok: false };
	const fields = attempt<Record<string, unknown> | undefined>(
		() => ({
			rulesHash: record['rulesHash'],
			host: record['host'],
			path: record['path'],
			documentId: record['documentId']
		}),
		undefined
	);
	if (
		fields === undefined ||
		typeof fields['rulesHash'] !== 'string' ||
		fields['rulesHash'].length === 0 ||
		fields['rulesHash'].length > MAX_HASH_LENGTH ||
		typeof fields['host'] !== 'string' ||
		fields['host'].length > MAX_HOST_LENGTH ||
		typeof fields['path'] !== 'string' ||
		fields['path'].length > MAX_PATH_LENGTH ||
		typeof fields['documentId'] !== 'number' ||
		!Number.isInteger(fields['documentId']) ||
		fields['documentId'] <= 0
	) {
		return { ok: false };
	}
	return {
		ok: true,
		value: Object.freeze({
			rulesHash: fields['rulesHash'],
			host: fields['host'],
			path: fields['path'],
			documentId: fields['documentId']
		})
	};
}

function keysEqual(a: RuleIndexCacheKey, b: RuleIndexCacheKey): boolean {
	return (
		a.rulesHash === b.rulesHash && a.host === b.host && a.path === b.path && a.documentId === b.documentId
	);
}

/** Structural validation of a `DomIndexValue` before it may be cached. */
function acceptValue(value: unknown): boolean {
	const record = asRecord(value);
	if (record === undefined) return false;
	return attempt<boolean>(() => {
		if (!Array.isArray(record['candidates'])) return false;
		const probe = asRecord(record['probe']);
		if (probe === undefined || !Array.isArray(probe['queries'])) return false;
		if (asRecord(record['excludedBy']) === undefined) return false;
		return true;
	}, false);
}

/** Narrowing core of `computeKey`; may only throw for hostile inputs. */
function computeKeyInner(input: unknown): CacheKeyResult {
	const record = asRecord(input);
	if (record === undefined) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-input' }) };
	}
	const rulesHash: unknown = record['rulesHash'];
	if (typeof rulesHash !== 'string' || rulesHash.length === 0 || rulesHash.length > MAX_HASH_LENGTH) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-rules-hash', field: 'rulesHash' }) };
	}
	const url = asRecord(record['url']);
	const host: unknown = url === undefined ? undefined : url['host'];
	const path: unknown = url === undefined ? undefined : url['path'];
	if (
		url === undefined ||
		typeof host !== 'string' ||
		host.length === 0 ||
		host.length > MAX_HOST_LENGTH ||
		typeof path !== 'string' ||
		path.length === 0 ||
		path.length > MAX_PATH_LENGTH ||
		!path.startsWith('/')
	) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-url', field: 'url' }) };
	}
	const documentId = resolveDocumentId(record['document']);
	if (!documentId.ok) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-document', field: 'document' }) };
	}
	return {
		ok: true,
		value: Object.freeze({ rulesHash, host, path, documentId: documentId.value })
	};
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Create a bounded rule-index cache. `options.capacity` must be a positive
 * integer (default 32); the cache evicts the oldest entry when full and
 * never grows beyond capacity. Never throws.
 */
export function createRuleIndexCache(options?: unknown): CacheCreateResult {
	let capacity = RULE_INDEX_CACHE_DEFAULT_CAPACITY;
	if (options !== undefined) {
		const record = asRecord(options);
		const rawCapacity: unknown = record === undefined ? undefined : record['capacity'];
		if (rawCapacity !== undefined) {
			if (typeof rawCapacity !== 'number' || !Number.isInteger(rawCapacity) || rawCapacity <= 0 || rawCapacity > 4096) {
				return { ok: false, error: Object.freeze({ reason: 'invalid-capacity' }) };
			}
			capacity = rawCapacity;
		} else if (record !== undefined && attempt(() => 'capacity' in record, true)) {
			return { ok: false, error: Object.freeze({ reason: 'invalid-capacity' }) };
		}
	}

	interface Entry {
		readonly key: RuleIndexCacheKey;
		readonly value: DomIndexValue;
	}
	let entries: Entry[] = [];
	let hits = 0;
	let misses = 0;
	let stores = 0;
	let invalidations = 0;
	let evictions = 0;

	const cache: RuleIndexCache = Object.freeze({
		computeKey(input: unknown): CacheKeyResult {
			// Any exception thrown while inspecting a hostile input collapses to
			// the generic `invalid-input` failure.
			return attempt<CacheKeyResult>(() => computeKeyInner(input), {
				ok: false,
				error: Object.freeze({ reason: 'invalid-input' })
			});
		},

		lookup(key: unknown): CacheLookupResult {
			const accepted = acceptKey(key);
			if (!accepted.ok) {
				misses += 1;
				return { hit: false, reason: 'empty' };
			}
			const k = accepted.value;
			for (const entry of entries) {
				if (keysEqual(entry.key, k)) {
					hits += 1;
					return { hit: true, value: entry.value };
				}
			}
			misses += 1;
			// Axis attribution: an entry matching the other two components
			// names exactly which axis changed.
			for (const entry of entries) {
				if (entry.key.documentId === k.documentId && entry.key.host === k.host && entry.key.path === k.path) {
					return { hit: false, reason: 'rules-hash-changed' };
				}
			}
			for (const entry of entries) {
				if (entry.key.documentId === k.documentId && entry.key.rulesHash === k.rulesHash) {
					return { hit: false, reason: 'url-changed' };
				}
			}
			for (const entry of entries) {
				if (entry.key.rulesHash === k.rulesHash && entry.key.host === k.host && entry.key.path === k.path) {
					return { hit: false, reason: 'document-changed' };
				}
			}
			return { hit: false, reason: 'empty' };
		},

		store(key: unknown, value: unknown): CacheStoreResult {
			const accepted = acceptKey(key);
			if (!accepted.ok) return { ok: false, error: Object.freeze({ reason: 'invalid-key' }) };
			if (!acceptValue(value)) return { ok: false, error: Object.freeze({ reason: 'invalid-value' }) };
			const cloned = cloneFrozen(value, 0);
			if (!cloned.ok) return { ok: false, error: Object.freeze({ reason: 'invalid-value' }) };
			// The clone is structurally identical to the validated value, so the
			// declared type carries over by construction (same narrowing pattern
			// as the dom-index port functions; not a type escape).
			const storedValue = cloned.value as DomIndexValue;
			// Replace an existing entry for the same key, else append with
			// oldest-first eviction at capacity.
			entries = entries.filter((entry) => !keysEqual(entry.key, accepted.value));
			if (entries.length >= capacity) {
				entries = entries.slice(entries.length - capacity + 1);
				evictions += 1;
			}
			entries.push({ key: accepted.value, value: storedValue });
			stores += 1;
			return { ok: true, stored: true };
		},

		invalidate(key?: unknown): CacheInvalidateResult {
			if (key === undefined) {
				const removed = entries.length;
				entries = [];
				invalidations += removed;
				return { ok: true, removed };
			}
			const accepted = acceptKey(key);
			if (!accepted.ok) return { ok: false, error: Object.freeze({ reason: 'invalid-key' }) };
			const before = entries.length;
			entries = entries.filter((entry) => !keysEqual(entry.key, accepted.value));
			const removed = before - entries.length;
			invalidations += removed;
			return { ok: true, removed };
		},

		stats(): RuleIndexCacheStats {
			return Object.freeze({
				hits,
				misses,
				stores,
				invalidations,
				evictions,
				size: entries.length,
				capacity
			});
		}
	});

	return { ok: true, value: cache };
}
