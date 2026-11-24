# Inherited HTTP integration and playground

This directory retains the upstream Defuddle Cloudflare Worker, site and
playground as a separate private npm project. It imports the engine source from
`../src/`. It is excluded from the `html2what-engine` tarball.

The engine's current API, site rules and local package installation are documented
in the [root README](../README.md). This directory is not the engine's release
identity. Its inherited domains, pricing, payment flows and policy pages describe
the upstream service; this fork has not deployed or verified that service.

## Running locally

```bash
npm ci
npm run dev
```

Wrangler uses the port configured in `wrangler.toml` (8788):

```bash
curl http://localhost:8788/https://example.com/article
```

`npm run build` builds the site assets, and `npm run check:playground` checks the
client playground. Root `npm run typecheck` and tests also cover this integration,
so install its dependencies before full repository verification. Deployment is a
separate operation and is not part of engine package verification.
