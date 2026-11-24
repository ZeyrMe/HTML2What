# HTML2What / Defuddle hard fork

## Current truth

- This repository is an independent hard fork of Defuddle. It does not promise upstream or historical consumer compatibility.
- Current package exports are `.`, `./browser`, and `./node`.
- The active public API is `read` plus `exportDocument`. `compat`, `full`, and the legacy default `Defuddle` class are not public entry points.
- The hard-fork migration and runtime-shell retirement are complete. Runtime state, source fallback and retries belong to application; the read boundary constructs the validated Profile once.
- Current architecture and responsibilities live in [docs/architecture.zh-CN.md](docs/architecture.zh-CN.md). PRD/RFC/Story files retain historical decisions and evidence; they do not authorize reopening completed migration work.

## Boundaries

- Keep `read`, Profile, SourceDocument, and exporter contracts explicit and fail-closed.
- Keep the five-stage order `find -> recover -> filter -> normalize -> export`.
- DOM-facing code uses injected ports/adapters; semantic core, validator, rule compiler, and exporters stay DOM-free.
- Preserve input ownership, sanitization, diagnostics, cancellation, determinism, and security tests.
- Do not add compatibility aliases, legacy response projections, migration harnesses, rollback flags, or old Markdown gates.
- The engine does not contain browser extension UI, `chrome.*`, picker, storage, permissions, or subscription code.

## Documentation order

Read and update documents in this order:

1. `docs/prd/README.zh-CN.md`
2. `docs/rfc/README.zh-CN.md`
3. `docs/stories/README.zh-CN.md`
4. The current audit snapshot and affected architecture/API docs

An RFC is not `implemented` until code, dedicated tests, shared regressions, and documentation evidence are complete. Story text can preserve historical evidence, but inherited status comes from the parent RFC.

## Build and test

```bash
npm run typecheck
npm test
npm run build
npm run lint:types
npm run lint:behaviors
npm run lint:boundaries
npm run lint:module-boundaries
npm run lint:innerhtml
npm run release:check
```

Use explicit fixture update commands only when intentionally changing the new Profile/exporter golden baseline.
