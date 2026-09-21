# RFC-5103 compatibility allowlist policy

Default allowlist file (used when `--allowlist` is omitted):
`docs/generated/release/compatibility-allowlist.json` — shipped **empty**.

Tool: `scripts/compatibility/diff-classifier.mjs` (RFC-5103 Story B).

## Entry schema (exact fields, no others)

```json
{
	"fixture": "tests/fixtures/example.html",
	"path": "tests/expected/example.md",
	"category": "byte",
	"reason": "…",
	"rfc": "RFC-5103",
	"reviewer": "…",
	"expires": "2026-12-31"
}
```

Rules:

- `fixture` — repo-relative POSIX path of the fixture; must match a fixture present in both manifests.
- `path` — the changed artifact (`expectedMarkdown`, profile artifact, or diagnostics artifact).
- `category` — one of `byte | semantic | defect | breaking`.
  - `byte` — pure serialization difference.
  - `semantic` — explicit human-asserted AST/semantic equivalence; the tool never auto-upgrades a diff to compatible.
  - `defect` — the old output was wrong; the diff is a fix.
  - `breaking` — intentional breaking change; **never passes silently**, always yields exit 1 and must be resolved by regenerating the baseline explicitly.
- `reason` — non-empty explanation.
- `rfc` — `RFC-<number>`, the RFC owning the accepted difference.
- `reviewer` — non-empty reviewer identity.
- `expires` — ISO `YYYY-MM-DD`, must be a valid calendar date and not in the past. Expired entries are rejected at load time (fail-closed).

Rejected: unknown fields, missing fields, invalid category/RFC/date, expired dates, duplicate `fixture`+`path` keys, absolute or `..` paths, and entries that match nonexistent or unchanged items (stale entries must be removed, not ignored).

## Gate semantics

Exit code 0 only when there are no diffs, or every diff is registered, valid, non-expired, non-breaking, and no allowlist/classification entry is stale. Any unregistered diff, breaking diff, or schema error exits 1. Usage errors exit 2.

Output is deterministic: items sorted by `(fixture, path)`; only relative paths, categories, statuses, and counts — no timestamps, absolute paths, file contents, or secret material.

## Registering an accepted difference

1. Run the classifier to confirm the diff and exit 1.
2. If it is a semantic/defect/breaking difference, pass `--classifications` with `[{"fixture": "...", "path": "...", "category": "semantic"}]` — the classification must be anchored to a real hash diff.
3. Append an allowlist entry (reviewer, reason, RFC, expiry) to the default file or your explicit `--allowlist` file.
4. Re-run; expect exit 0 with the item reported as `allowed`.
