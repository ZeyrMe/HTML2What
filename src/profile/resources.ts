/**
 * RFC-3102 Story B — production resource contract.
 *
 * Pure, DOM-free registry for external resources (images, media, …)
 * referenced by extracted content:
 *
 * - Only `http:` / `https:` URLs are accepted.
 * - URLs are canonicalized with `new URL(raw, baseUrl)`; failures surface
 *   as `Result` errors instead of thrown exceptions.
 * - Entries are deduplicated by canonical URL; for a repeated canonical
 *   URL the first metadata seen per field (`alt` / `title` / `source`) wins.
 * - Ids (`r1`, `r2`, …) are assigned in lexicographic order of the
 *   first-seen canonical URL, so output is deterministic and stable.
 * - Every exported object and array is frozen.
 * - No resource is ever downloaded; this module performs no network I/O.
 */

declare const ResourceIdBrand: unique symbol

/** Branded string identifying a registered resource (e.g. `"r1"`). */
export type ResourceId = string & { readonly [ResourceIdBrand]: 'ResourceId' }

/** A single resource reference collected during extraction. */
export interface ResourceInput {
  /** Raw URL as found in the source document; may be relative to `baseUrl`. */
  readonly url: string
  /** Alternate text, when known. First value seen per canonical URL wins. */
  readonly alt?: string
  /** Title attribute, when known. First value seen per canonical URL wins. */
  readonly title?: string
  /** Human-readable source label. First value seen per canonical URL wins. */
  readonly source?: string
}

/** A deduplicated resource with a stable id. */
export interface Resource {
  readonly id: ResourceId
  /** Canonical absolute URL. */
  readonly url: string
  readonly alt?: string
  readonly title?: string
  readonly source?: string
}

/** Immutable, deduplicated collection of resources. */
export interface ResourceRegistry {
  readonly resources: readonly Resource[]
}

export type ResourceUrlErrorCode = 'empty-url' | 'invalid-url' | 'unsupported-protocol'

export interface ResourceUrlError {
  readonly code: ResourceUrlErrorCode
  /** The raw, un-normalized input value that failed validation. */
  readonly raw: string
  readonly message: string
}

export interface ResourceRegistryError extends ResourceUrlError {
  /** Index of the offending input within the `inputs` array. */
  readonly index: number
}

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E }

export type NormalizeResourceUrlResult = Result<string, ResourceUrlError>
export type CreateResourceRegistryResult = Result<ResourceRegistry, ResourceRegistryError>

interface ResourceMetadata {
  alt?: string
  title?: string
  source?: string
}

/**
 * Canonicalize `raw` against `baseUrl`.
 *
 * Accepts only `http:` / `https:` results (after resolution), so absolute
 * inputs with dangerous schemes (`javascript:`, `data:`, …) and relative
 * inputs resolved against a non-web base are rejected.
 */
export function normalizeResourceUrl(
  raw: string,
  baseUrl: string | URL,
): NormalizeResourceUrlResult {
  if (typeof raw !== 'string') {
    return err(urlError('invalid-url', String(raw), 'Resource URL must be a string.'))
  }
  if (raw.trim().length === 0) {
    return err(urlError('empty-url', raw, 'Resource URL must not be empty.'))
  }

  let parsed: URL
  try {
    parsed = new URL(raw, baseUrl)
  } catch {
    return err(
      urlError(
        'invalid-url',
        raw,
        `Invalid resource URL "${raw}" relative to base "${String(baseUrl)}".`,
      ),
    )
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return err(
      urlError(
        'unsupported-protocol',
        raw,
        `Resource URL "${raw}" resolves to unsupported protocol "${parsed.protocol}"; only http: and https: are allowed.`,
      ),
    )
  }

  return ok(parsed.href)
}

/**
 * Build a frozen registry from raw inputs.
 *
 * - Invalid inputs abort the whole build with a `ResourceRegistryError`.
 * - Deduplication is keyed on the canonical URL; metadata (`alt`, `title`,
 *   `source`) is merged per field, first value wins.
 * - `id` values (`r1`, `r2`, …) follow the lexicographic order of the
 *   first-seen canonical URLs.
 * - No network requests are made.
 */
export function createResourceRegistry(
  inputs: readonly ResourceInput[],
  baseUrl: string | URL,
): CreateResourceRegistryResult {
  const metadataByCanonicalUrl = new Map<string, ResourceMetadata>()

  for (const [index, input] of inputs.entries()) {
    const normalized = normalizeResourceUrl(input.url, baseUrl)
    if (!normalized.ok) {
      return err(registryError(normalized.error, index))
    }

    const canonicalUrl = normalized.value
    const existing = metadataByCanonicalUrl.get(canonicalUrl)
    if (existing === undefined) {
      metadataByCanonicalUrl.set(canonicalUrl, {
        alt: input.alt,
        title: input.title,
        source: input.source,
      })
    } else {
      // Same canonical URL: keep the first metadata seen for each field.
      existing.alt ??= input.alt
      existing.title ??= input.title
      existing.source ??= input.source
    }
  }

  const canonicalUrls = [...metadataByCanonicalUrl.keys()].sort(compareLexicographically)

  const resources: Resource[] = []
  for (const [position, canonicalUrl] of canonicalUrls.entries()) {
    const metadata = metadataByCanonicalUrl.get(canonicalUrl)
    if (metadata === undefined) {
      // Unreachable: every key comes from the map above.
      continue
    }
    resources.push(createResource(toResourceId(position + 1), canonicalUrl, metadata))
  }

  return ok(Object.freeze({ resources: Object.freeze(resources) }))
}

/**
 * Serialize a registry to deterministic JSON (two-space indent).
 *
 * Property order follows construction order (`id`, `url`, `alt`, `title`,
 * `source`); absent metadata fields are omitted entirely.
 */
export function serializeResourceRegistry(registry: ResourceRegistry): string {
  return JSON.stringify({ resources: registry.resources }, null, 2)
}

/**
 * Sole brand-introduction point. Ids are engine-generated from a numeric
 * position only; caller input never flows through this cast.
 */
function toResourceId(index: number): ResourceId {
  return `r${index}` as ResourceId
}

function createResource(id: ResourceId, url: string, metadata: ResourceMetadata): Resource {
  const resource: {
    id: ResourceId
    url: string
    alt?: string
    title?: string
    source?: string
  } = { id, url }
  if (metadata.alt !== undefined) {
    resource.alt = metadata.alt
  }
  if (metadata.title !== undefined) {
    resource.title = metadata.title
  }
  if (metadata.source !== undefined) {
    resource.source = metadata.source
  }
  return Object.freeze(resource)
}

function urlError(
  code: ResourceUrlErrorCode,
  raw: string,
  message: string,
): ResourceUrlError {
  return Object.freeze({ code, raw, message })
}

function registryError(error: ResourceUrlError, index: number): ResourceRegistryError {
  return Object.freeze({
    code: error.code,
    raw: error.raw,
    message: error.message,
    index,
  })
}

function ok<T>(value: T): Result<T, never> {
  const result: { readonly ok: true; readonly value: T } = { ok: true, value }
  return Object.freeze(result)
}

function err<E>(error: E): Result<never, E> {
  const result: { readonly ok: false; readonly error: E } = { ok: false, error }
  return Object.freeze(result)
}

/** Code-unit lexicographic comparison (stable, deterministic). */
function compareLexicographically(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}
