# Defuddle hard fork

This repository is an independent HTML document-extraction engine. It keeps useful extraction algorithms from Defuddle, but it does not promise compatibility with upstream Defuddle, its old package entries, its legacy response shape, or its historical Markdown byte output.

The current public surface and migration status are tracked in:

- [Current boundary and contract audit](docs/planning-audit-2026-09-26-boundary-closeout.zh-CN.md)
- [Architecture](docs/architecture.zh-CN.md)
- [PRD index](docs/prd/README.zh-CN.md)
- [RFC index](docs/rfc/README.zh-CN.md)
- [Story index](docs/stories/README.zh-CN.md)
- [RFC-6201: contract closeout](docs/rfc/rfc-6201-engine-contract-closeout.zh-CN.md)

## Public API

The package exports three entry paths:

```text
.
./browser
./node
```

The stable verbs are `read` and `exportDocument`.

```ts
import { read, exportDocument } from 'defuddle';

const result = await read(html, {
  url: 'https://example.com/article',
  // Browser callers inject parseHtml; Node may use its optional parser.
  parseHtml,
});

if (result.status === 'success') {
  const output = exportDocument(result.profile, { format: 'commonmark' });
  if (output.status === 'success' || output.status === 'lossy') {
    console.log(output.output);
  }
}
```

`read` accepts an HTML string or a standard DOM `Document`. `exportDocument` accepts only a validated Profile. Supported formats are `commonmark`, `gfm`, `obsidian`, `html`, and `plain`.

The old `Defuddle` default class and `compat` / `full` package entries are not part of the public API.

## Site rules

Pass an ordered array of declarative rules through `read(input, { url, rules })`.
Rules are plain data; the engine validates them and applies selectors to its
working clone. The host owns loading, persistence and subscription updates.

```ts
const result = await read(html, {
  url: 'https://example.com/posts/one',
  rules: [{
    id: 'example.article',
    match: { hostnames: ['example.com'], pathPrefixes: ['/posts/'] },
    content: ['main article', 'article'],
    remove: ['.subscription-promo'],
  }],
});
```

Conditions within `match` are ANDed. Values within `hostnames` or `pathPrefixes`
are ORed; `requiredSelectors` must all exist and `forbiddenSelectors` must all
be absent. `*.example.com` matches subdomains, not the bare domain. Selectors
use the supplied DOM implementation's CSS syntax.

The first available content selector in rule order wins; removals from every
matching rule are combined. Active host rules choose the DOM pipeline, so
platform APIs and quality retries cannot override their selection. Missing
content selectors fall back to normal extraction when no removal action remains.
With `diagnostics: true`, `rule-applied` and `rule-content-missing` explain this
choice. Removal selectors cannot delete the document/body or the chosen content
root and its ancestors. Invalid rule data or selectors return `READ_INPUT_INVALID`
before source ownership is taken. Complex recovery stays in built-in handlers;
rules cannot supply executable code or custom handlers.

## CLI

```bash
npx defuddle parse page.html
npx defuddle parse https://example.com/article
cat page.html | npx defuddle parse --json
npx defuddle parse page.html --markdown
npx defuddle parse page.html --rules rules.json --markdown
npx defuddle parse page.html --output result.html
```

The CLI accepts a local file, HTTP(S) URL, or stdin. It can emit HTML, CommonMark, JSON, frontmatter, or a selected property.

## Runtime model

The production pipeline is:

```text
SourceDocument
  -> find
  -> recover
  -> filter
  -> normalize
  -> ValidatedDocumentProfile
  -> exportDocument
```

The hard-fork migration is complete. The application owns request-local runtime state, source fallback and retries; stages own extraction algorithms. The read boundary builds one validated Profile, and exporters consume that Profile without reading the source DOM. Browser extension UI and storage belong to a separate consumer project.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

The project requires Node.js 20 or newer. Engineering constraints are defined in [docs/engineering-constraints.zh-CN.md](docs/engineering-constraints.zh-CN.md).
