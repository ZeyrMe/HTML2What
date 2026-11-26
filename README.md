# HTML2What Engine

HTML2What turns web documents into a validated document Profile, then exports CommonMark, GFM, Obsidian Markdown, HTML or plain text. It is an independent fork of [Defuddle](https://github.com/kepano/defuddle); upstream attribution and the MIT license are preserved in [docs/attribution.md](docs/attribution.md).

The engine architecture is in place: one public read boundary, application-owned extraction, built-in semantic recovery, declarative site rules, one Profile construction boundary and DOM-free exporters. The current work is complete for this scope; extraction improvements should start from a concrete failing page or consumer need. See [the current architecture and completion criteria](docs/architecture.zh-CN.md). Historical [PRDs](docs/prd/README.zh-CN.md), [RFCs](docs/rfc/README.zh-CN.md) and [Stories](docs/stories/README.zh-CN.md) record earlier decisions, not an active implementation queue.

## Install from this checkout

Requires Node.js 20 or newer; release verification uses the major in `.nvmrc`.
The package identity is `html2what-engine`, and its CLI is `html2what`. The retained
`0.19.4` version identifies the inherited baseline; these instructions do not
assume a registry release of this fork.

```bash
npm ci
npm run build
npm pack --ignore-scripts
# In your consumer project, using the resulting absolute tarball path:
npm install /path/to/html2what-engine-0.19.4.tgz
```

Node string reads use the optional `linkedom` parser. Install it explicitly if
optional dependencies were omitted, or inject your own `parseHtml` function.

## Public API

The package exports `html2what-engine`, `html2what-engine/node` (the same Node
surface), and `html2what-engine/browser`. All expose `read` and `exportDocument`.
Both CommonJS and ESM consumers are supported.

```ts
import { read, exportDocument } from 'html2what-engine';

const result = await read('<article><h1>Example</h1><p>Hello.</p></article>', {
  url: 'https://example.com/article',
});

if (result.status === 'failure') {
  console.error(result.error, result.issues);
} else {
  const output = exportDocument(result.profile, { format: 'commonmark' });
  if (output.status !== 'failure') console.log(output.output);
}
```

`read` accepts an HTML string or a standard DOM `Document`. Supply an absolute
URL through `url` or the input document. It validates options before parsing and
operates on private working trees without changing the caller's DOM. Expected
input failures are structured results; unexpected engine errors propagate.
`diagnostics: true` includes read diagnostics. It does not change extracted content.
Known losses include failed MathML conversion preserved as code, unresolved footnote
markers preserved as superscripts, unsupported list starts and checkbox state,
canonicalization fallbacks and resource-limit truncation. Conversion diagnostics
are deduplicated and bounded, with fixed messages that do not quote source content.

Task items carry optional `checked` state; literal `[x]` text remains ordinary text.

New Profiles use schema 2.0. Persisted 1.0–1.2 inputs remain accepted: the
validation boundary upgrades their simple tables to the current representation.
The optional `sourceUrl` records the known input HTTP(S) location. Metadata
claims stay optional; no missing value is guessed. Empty `resources` and
`diagnostics` placeholders and the `provenance` registry may be omitted. Runtime
diagnostics stay in read/export results; explicit provenance references must
still resolve when supplied.
Tables retain captions, row sections, cell header flags, spans and block content.
Complex tables use safe HTML in Markdown; simple tables use pipe syntax.
Internal links resolve to Profile node ids; unsupported targets retain readable
content with a diagnostic. Markdown anchors require consumers that allow HTML. Ordered lists retain
`start` values from 0 through 999999999, and code blocks retain their whitespace.

Browser callers pass a `Document`, or inject `parseHtml` for string input:

```ts
import { read } from 'html2what-engine/browser';

const result = await read(document, { diagnostics: true });
const fromString = await read(html, {
  url: 'https://example.com/article',
  parseHtml: source => new DOMParser().parseFromString(source, 'text/html'),
});
```

`exportDocument` consumes a validated Profile and never reads the source DOM.
Formats are `commonmark`, `gfm`, `obsidian`, `html`, and `plain`. Its result is
`success`, `lossy` (with degradations), or `failure`. The Profile is the shared
intermediate representation, so output format choices do not rerun extraction.
The legacy default class, flat response, `compat`, and `full` entries are retired.

## Site rules

Pass an ordered array of plain-data rules through `read(input, { url, rules })`.
The host owns file loading, storage and subscription updates. The engine owns
validation, matching and application on its working clone.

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

After installing the local tarball, use its binary in your consumer project:

```bash
./node_modules/.bin/html2what parse page.html
./node_modules/.bin/html2what parse https://example.com/article --markdown
cat page.html | ./node_modules/.bin/html2what parse --json
./node_modules/.bin/html2what parse page.html --rules rules.json --markdown
./node_modules/.bin/html2what parse page.html --output result.html
```

The CLI accepts a local file, HTTP(S) URL, or stdin. `rules.json` contains the
same ordered rule array shown above. Local-file/stdin reads use the sentinel
URL `https://cli.invalid/`; use DOM conditions to match such rules.
`--json` emits `{ profile, diagnostics }`; `--property title` reads a metadata
claim, and `--frontmatter` prepends canonical metadata to HTML or Markdown.

## Development and verification

```bash
npm ci
npm ci --prefix website
npm run typecheck
npm run build
npm run lint:types
npm run lint:behaviors
npm run lint:boundaries
npm run lint:module-boundaries
npm run lint:innerhtml
npm run release:drill
npm test
npm run test:jsdom
npm run size
npm run release:check
```

The release drill refreshes deterministic tarball evidence after package,
source or README changes; run it before the full test suite. Package smoke
checks build privately, install into an external scratch consumer, then exercise
Node/browser imports and the installed CLI. Golden tests preserve the existing
209-page × 5-format manifest; updates require explicit opt-in.

[Engineering constraints](docs/engineering-constraints.zh-CN.md) and the
[release runbook](docs/release-runbook.md) describe the gates. `website/` is an
inherited HTTP integration/playground with its own dependencies, outside the
published engine package; see [website/README.md](website/README.md). Browser
extensions, picker UI, rule persistence and subscriptions belong to consumers.
