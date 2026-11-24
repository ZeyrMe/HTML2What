# HTML2What agent instructions

## Current source of truth

- Usage, public API and rule format: [README.md](README.md).
- Runtime responsibilities and completed scope: [docs/architecture.zh-CN.md](docs/architecture.zh-CN.md).
- Engineering constraints: [docs/engineering-constraints.zh-CN.md](docs/engineering-constraints.zh-CN.md).
- Release operations and evidence: [docs/release-runbook.md](docs/release-runbook.md).
- PRD/RFC/Story and dated audits are history; their deferred/migration text is not an active work queue.

## Change boundaries

- Keep the public surface `read` / `exportDocument` at root, `/node`, `/browser`.
- Application owns source/attempt policy and request runtime; stages own extraction algorithms.
- Preserve `find -> recover -> filter -> normalize -> export` runner order.
- Construct the validated Profile once at the read boundary; exporters consume only Profile.
- Keep rules declarative in `src/rules/`; host loading/storage and complex built-in recovery stay outside it.
- New production abstractions require an actual caller and observable acceptance; do not add speculative registries, compilers or parallel pipelines.
- Do not reopen legacy API compatibility, runtime-shell migration or retired Markdown gates.
- Browser extension UI, picker, storage, permissions and subscriptions belong to consumers.
- `website/` is a separate inherited integration project, excluded from the engine package.

## Work and verification

- Finish one coherent block, inspect it, fix findings, run relevant checks, commit, then start the next block.
- Follow existing Conventional Commit style with Chinese descriptions.
- Do not change extraction algorithms, scores or performance as part of behavior-preserving cleanup.
- Preserve existing golden output unless the task explicitly authorizes behavior changes.

| Check | Command |
| --- | --- |
| Targeted test | `npx vitest run path/to/file.test.ts` |
| Second DOM | `npm run test:jsdom -- path/to/file.test.ts` |
| Types | `npm run typecheck` |
| Boundary/type gates | `npm run lint:types && npm run lint:behaviors && npm run lint:boundaries && npm run lint:module-boundaries && npm run lint:innerhtml` |
| Full validation | Commands in README.md |

- Install both root and website dependencies for full typecheck/tests.
- After source/package/README changes, refresh deterministic evidence with `npm run release:drill` before full tests.
- Generate release metadata with `npm run release:check`; do not hand-edit generated reports.
- Explicit golden update switches are documented in engineering constraints; ordinary tests must not write golden files.

<!-- astrlink-debug:begin -->
## AstrLink local data

AstrLink added this section with its agent debugging tools and removes it when they are uninstalled.

- Do not read, copy, search, or open AstrLink's data directories (`/Users/yun/Library/Application Support/com.astrlink.desktop`, `/Users/yun/Library/Application Support/com.astrlink.desktop.isolated`), its raw key pin files (`/Users/yun/Library/Application Support/com.astrlink.desktop/raw-key-pins.json`, `/Users/yun/Library/Application Support/com.astrlink.desktop.isolated/raw-key-pins.json`), any `astrlink.db*` file, or `~/.astrlink/control-session.json`, and do not run `sqlite3` on them.
- The control socket and the session token only carry observer access. Do not use them to change AstrLink settings.
<!-- astrlink-debug:end -->
