/**
 * RFC-3203 Story B — centralized Profile security policy entry point.
 *
 * DOM-free, frozen, auditable: the single home for URL scheme decisions and
 * the Profile field whitelist. The canonicalizer, defined fallback, runtime
 * validator and (via re-export) the legacy `src/utils/dom.ts` API all read
 * their policy from here. HTML parsing stays strictly in adapters and tests.
 */
export * from './url-policy';
export * from './attribute-policy';
