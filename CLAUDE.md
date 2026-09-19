# Defuddle

Extracts main content from web pages as clean HTML.

## Fork direction

- Current `main` is the Defuddle 0.19.4 behavior baseline; the target HTML2What architecture is specified in `docs/architecture.zh-CN.md`.
- Formal implementation scopes and acceptance criteria are indexed in `docs/prd/README.zh-CN.md`; P0 baseline cleanup is a prerequisite, not a feature PRD.
- Proposed technical decisions are indexed in `docs/rfc/README.zh-CN.md`; an RFC must not be described as implemented until its code, tests, migration, and documentation are complete.
- `docs/stories/README.zh-CN.md` maps every RFC to Story A/B/C. Implement Stories in dependency order, keep each Story independently testable, and do not mark an RFC implemented until all three Story tests and shared regressions pass.
- `docs/engineering-constraints.zh-CN.md` is mandatory: keep `strict: true`, explicitly enable `noImplicitAny` and `noUncheckedIndexedAccess`, ban `any` and type-escape casts, avoid JavaScript metaprogramming/monkey patches, and keep semantic core modules DOM-free.
- DOM-facing code must use injected ports/adapters and must not depend on browser globals or concrete linkedom/JSDOM classes.
- Current implementation scope is the successor engine only. Do not create extension code, `chrome.*` integrations, popup, picker, storage, permissions, or subscription-update code in this project yet.
- Keep current behavior and target design distinct in code, tests, and documentation.
- Before structural refactoring, freeze intermediate HTML/Profile output as well as Markdown output.
- Mechanical extraction and behavior changes must be separate steps; do not reorder the current pipeline while claiming a zero-diff split.
- The successor engine is a modular monolith: core, handlers, official rules, and exporters stay in one versioned project until their contracts are stable.
- The browser extension is a separate project that imports the engine package; it owns Chrome APIs, UI, picker, storage, and subscription updates.
- Selector/match data and normalization handler code may live in separate source directories, but they form one versioned rule capability and must be tested together.
- All source paths, including site/API extractors, must eventually converge on one normalization and Profile validation boundary.

## Project structure

- `src/defuddle.ts` — Core parsing pipeline
- `src/standardize.ts` — HTML normalization (headings, code blocks, footnotes)
- `src/removals/scoring.ts` — Content scoring to remove non-content blocks
- `src/constants.ts` — Exact/partial selectors for clutter removal
- `src/elements/` — Element-specific rules (code, footnotes, math)
- `src/extractors/` — Site-specific extractors
- `src/utils/dom.ts` — DOM utilities (`parseHTML`, `serializeHTML`)
- `src/index.ts` / `src/index.full.ts` — Bundle entry points (UMD, `export: 'default'`)
- `website/src/convert.ts` — Cloudflare Worker API (defuddle.md)

## Environments

- **Browser** (`defuddle`, `defuddle/full`) — Native DOM. Used by extensions and web apps.
- **Node.js** (`defuddle/node`) — Accepts any DOM `Document` (linkedom, JSDOM, happy-dom, etc.). Async API.
- **CLI** (`src/cli.ts`) — linkedom. Supports `--markdown` and `--json` flags.
- **Cloudflare Worker** (`website/src/convert.ts`) — linkedom, most constrained DOM.

## Build and test

- `npm run build` — Build all bundles
- `npm test` — Run Vitest
- `npm run typecheck` — Check root, test, and website TypeScript projects with strict indexed access
- `npm run lint:types` — Reject explicit `any`, type-escape assertions, `@ts-ignore`, and production non-null assertions
- `npm run lint:boundaries` — Check DOM implementation and host-global boundaries
- `npm run lint:innerhtml` — Check direct unsafe HTML assignments
- `npm run test:update-fixtures` — Explicitly create or update fixture expected output
- `npm run test:update-intermediate-goldens` — Explicitly create or update representative transitional HTML/Profile snapshots

### Testing across environments

Always use `curl` when testing the Worker or defuddle.md — do not open URLs in a browser.

1. **Worker** — run with `cd website && npx wrangler dev`, then:
   ```bash
   curl http://localhost:8787/https://stephango.com/saw
   ```
2. **defuddle.md** — same pattern against production:
   ```bash
   curl https://defuddle.md/https://stephango.com/saw
   ```
3. **CLI**: `npx defuddle parse https://stephango.com/saw --markdown`
4. **Vitest fixtures**: HTML files in `tests/fixtures/` with expected output in `tests/expected/`

## Debugging content extraction

### Pipeline order

1. Flatten shadow DOM (`flattenShadowRoots`)
2. Resolve React streaming SSR (`resolveStreamedContent`)
3. Find main content (auto-detection or `contentSelector`)
4. Remove adjacent metadata blocks and adopt external footnotes
5. `standardizeFootnotes` — runs before removals because CSS sidenotes use `display:none`
6. `standardizeCallouts` — converts GitHub alerts, Bootstrap alerts, callout asides before selector removal strips `.alert` etc.
7. `removeSmallImages`
8. `removeHiddenElements`
9. `removeEyebrowLabel`
10. `removeBySelector` — exact and partial selectors from `src/constants.ts`
11. `removeLowScoring`
12. `removeByContentPattern` — content-based removal (read time, boilerplate, article cards)
13. `standardizeContent` — final HTML normalization
14. Resolve relative URLs, deduplicate images, and sanitize the final output

### Pipeline toggles

```typescript
new Defuddle(document, {
  removeSmallImages: false,
  removeHiddenElements: false,
  removeLowScoring: false,
  removeExactSelectors: false,
  removePartialSelectors: false,
  removeContentPatterns: false,
  standardize: false,  // disables footnote/callout recovery and final standardization
  includeReplies: false, // excludes replies from extractors like Reddit, HN, GitHub, Twitter/X
}).parse();
```

### Debug mode

```typescript
const result = new Defuddle(document, { debug: true }).parse();
result.debug.contentSelector; // CSS path of chosen content element
result.debug.removals;        // array of {step, selector, reason, text}
```

Debug mode preserves class/id/data-* attributes and skips div flattening. Use `contentSelector` to bypass auto-detection when it picks the wrong element.

### Debugging strategy

1. Check `result.debug.removals` for unexpected entries
2. Disable steps one at a time to find which one removes the content
3. For selector issues, check `EXACT_SELECTORS` and `PARTIAL_SELECTORS` in `src/constants.ts`
4. Elements inside `<pre>` or `<code>` are protected from selector removal
5. After fixing, create a minimal fixture in `tests/fixtures/` with expected output in `tests/expected/` to prevent regressions. Anonymize fixtures — replace real names, emails, URLs, and identifying content with generic placeholders. **Verify the fixture fails before applying the fix** — run `npm test` with the fix reverted (or with the expected output reflecting the buggy behavior) to confirm the fixture actually exercises the bug. A fixture that passes on both old and new code proves nothing.

### Rules

- **Never use `innerHTML` directly.** Always use `parseHTML()` from `src/utils/dom.ts` which parses via `<template>` elements (no script execution, no resource loading).
- **Sanitize URLs** — `javascript:`, `blob:`, and non-image `data:` URLs must be stripped from `href`/`src` attributes; `data:image/*` is allowed except as an iframe `src`. `srcdoc` must be stripped from iframes. `on*` event handler attributes must be removed. See `isDangerousUrl()` in `src/utils/dom.ts` and `_stripUnsafeElements()` in `src/defuddle.ts`, which runs on the main extraction output regardless of which pipeline steps are enabled.
- **Never interpolate page-derived values into HTML strings unescaped.** Extractors that build HTML from template literals (e.g. `` `<img src="${src}" alt="${alt}">` ``) must wrap every interpolated value in `escapeHtml()` from `src/utils/dom.ts`, or build the node via `createElement`/`setAttribute` + `serializeHTML()`. An unescaped `"` lets attacker-controlled values (image `alt`/`src`, `og:image`, descriptions) inject new attributes (XSS, e.g. GHSA-jg4p-g6xj-4qmf). Downstream sanitization is a backstop, not a substitute — escape at the point of interpolation. Cover new extractors with a poisoned-attribute case in `tests/extractor-xss.test.ts`.

### Common pitfalls
- **UMD exports**: `export: 'default'` in webpack means named exports must be static properties on the default class (see `src/index.full.ts`).
- **Live HTMLCollections**: `getElementsByTagName` returns live collections. Convert to static arrays with `Array.from()` before mutating the DOM.
