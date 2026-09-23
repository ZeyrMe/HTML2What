/**
 * RFC-5303 public compatibility entry (`defuddle/compatibility`).
 *
 * Re-exports the DOM-free, dependency-free version-contract surface:
 * compatibility manifest (create/parse/serialize + current manifest), the
 * version-change classifier, the fail-closed pre-validation gates and the
 * migration-guide renderer. Pure data and pure functions only — no DOM, no
 * host globals, no engine runtime imports.
 */

export * from './compatibility/index';
