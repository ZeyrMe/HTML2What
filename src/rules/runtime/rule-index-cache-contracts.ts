/**
 * RFC-4303 Story C — runtime rule-index cache contracts.
 *
 * Pure, DOM-free contracts for caching the outcome of one
 * `evaluateRuleCandidates` run. The cache key is the triple
 * (compiled-rules hash, effective URL, document identity): a hit requires
 * all three components to match exactly. In particular, DOM hits are never
 * reused across documents — document identity is opaque object identity
 * resolved through a WeakMap (no host globals, no `crypto`, no network),
 * so a cache entry can never outlive or leak its document.
 *
 * Cached values are defensively deep-copied and deep-frozen on store, and
 * returned frozen on hit; callers cannot corrupt the cache through the
 * returned reference, and later mutating the value they passed in cannot
 * retroactively change what is cached. All operations are total and
 * never-throwing, and hit/miss/invalidate outcomes are structured data.
 *
 * Module constraints: pure and DOM-free; no `any`, no type-escape
 * assertions, no metaprogramming, no dynamic imports; accepted results are
 * deeply frozen plain data.
 */

import type { DomIndexValue } from './dom-probe-contracts';

// ---------------------------------------------------------------------------
// Cache key
// ---------------------------------------------------------------------------

/**
 * Frozen composite cache key. Hit requires equality of every component:
 * `rulesHash` (compiled rule set content hash), the normalized URL
 * (`host` + `path` of the effective `UrlQuery`), and `documentId` (opaque
 * identity integer; different Document objects always get different ids).
 */
export interface RuleIndexCacheKey {
	readonly rulesHash: string;
	readonly host: string;
	readonly path: string;
	readonly documentId: number;
}

/** Why key computation was rejected. */
export type CacheKeyReason =
	| 'invalid-input'
	| 'invalid-rules-hash'
	| 'invalid-url'
	| 'invalid-document';

/** One frozen key-computation error. */
export interface CacheKeyError {
	readonly reason: CacheKeyReason;
	/** Offending field when known. */
	readonly field?: string;
}

/** Discriminated key result; key computation never throws. */
export type CacheKeyResult =
	| { readonly ok: true; readonly value: RuleIndexCacheKey }
	| { readonly ok: false; readonly error: CacheKeyError };

// ---------------------------------------------------------------------------
// Lookup / store / invalidate
// ---------------------------------------------------------------------------

/**
 * Why a lookup missed. Axis reasons mean an entry exists that matches the
 * other two components of the key triple — i.e. the miss is attributable
 * to exactly that component changing.
 */
export type CacheMissReason =
	/** Cache (or the relevant slot) is empty — nothing related is stored. */
	'empty'
	/** Same document and URL stored, but the compiled rules hash changed. */
	| 'rules-hash-changed'
	/** Same document and rules hash stored, but the effective URL changed. */
	| 'url-changed'
	/** Same rules hash and URL stored, but the document identity changed. */
	| 'document-changed';

/** Discriminated lookup result; lookup never throws and never re-probes. */
export type CacheLookupResult =
	| { readonly hit: true; readonly value: DomIndexValue }
	| { readonly hit: false; readonly reason: CacheMissReason };

/** Why a store was rejected. */
export type CacheStoreReason = 'invalid-key' | 'invalid-value';

/** Discriminated store result; storing never throws. */
export type CacheStoreResult =
	| { readonly ok: true; readonly stored: true }
	| { readonly ok: false; readonly error: { readonly reason: CacheStoreReason } };

/** Discriminated invalidation result; invalidation never throws. */
export type CacheInvalidateResult =
	| { readonly ok: true; readonly removed: number }
	| { readonly ok: false; readonly error: { readonly reason: 'invalid-key' } };

// ---------------------------------------------------------------------------
// Cache statistics
// ---------------------------------------------------------------------------

/** Frozen, monotonic counters plus current occupancy. */
export interface RuleIndexCacheStats {
	readonly hits: number;
	readonly misses: number;
	readonly stores: number;
	readonly invalidations: number;
	readonly evictions: number;
	/** Number of entries currently stored. */
	readonly size: number;
	/** Maximum number of entries (fixed at creation). */
	readonly capacity: number;
}

// ---------------------------------------------------------------------------
// Cache instance
// ---------------------------------------------------------------------------

/**
 * Frozen cache instance API. Every method is total, synchronous,
 * DOM-free, and never throws. `documentId` is the only document-derived
 * state; the cache never retains a document reference.
 */
export interface RuleIndexCache {
	/**
	 * Compute the composite cache key. `input.rulesHash` is the compiled
	 * rules hash (opaque non-empty string), `input.url` an effective
	 * `UrlQuery`-shaped object, `input.document` the Document (any object;
	 * identity only). Repeated calls for the same document object return
	 * the same `documentId`.
	 */
	readonly computeKey: (input: unknown) => CacheKeyResult;
	/** Look up a stored evaluation for a key. Hit only on full triple match. */
	readonly lookup: (key: unknown) => CacheLookupResult;
	/** Deep-copy, deep-freeze, and store an evaluation result under a key. */
	readonly store: (key: unknown, value: unknown) => CacheStoreResult;
	/**
	 * Drop the entry for one key (`removed` is 0 or 1), or every entry when
	 * called without a key.
	 */
	readonly invalidate: (key?: unknown) => CacheInvalidateResult;
	/** Frozen snapshot of the counters. */
	readonly stats: () => RuleIndexCacheStats;
}

/** Why cache creation was rejected. */
export type CacheCreateReason = 'invalid-capacity' | 'invalid-input';

/** Discriminated creation result; creation never throws. */
export type CacheCreateResult =
	| { readonly ok: true; readonly value: RuleIndexCache }
	| { readonly ok: false; readonly error: { readonly reason: CacheCreateReason } };

/** Default capacity when no option is given (bounded memory by design). */
export const RULE_INDEX_CACHE_DEFAULT_CAPACITY = 32;

// ---------------------------------------------------------------------------
// Document identity
// ---------------------------------------------------------------------------

/** Discriminated document-identity result; never throws, never retains. */
export type DocumentIdResult =
	| { readonly ok: true; readonly value: number }
	| { readonly ok: false; readonly error: { readonly reason: 'invalid-document' } };
