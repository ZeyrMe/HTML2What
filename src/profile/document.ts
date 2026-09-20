/**
 * DOM-free document profile model.
 *
 * A `DocumentProfile` is the frozen, deterministic result of the extraction
 * pipeline: metadata claims about the document, the normalized content tree,
 * and reserved (currently empty) collections for resources, diagnostics, and
 * provenance. This module must stay free of any DOM dependency — it operates
 * on plain data only.
 */

import type { ProfileNode } from './nodes';

/**
 * Profile schema version: an independent data contract version, explicitly
 * not the NPM package version. It is defined here rather than imported from
 * the validator module so that this module stays DOM-free and free of
 * runtime imports; its value must stay in sync with the validator's
 * `PROFILE_SCHEMA_VERSION`.
 */
export interface ProfileSchemaVersion {
  readonly major: number;
  readonly minor: number;
}

/** The profile schema version written by this factory and serializer. */
export const PROFILE_SCHEMA_VERSION: Readonly<ProfileSchemaVersion> =
  Object.freeze({ major: 1, minor: 0 });

/** Closed set of metadata keys extracted from a document. */
export type MetadataClaimKey =
  | 'title'
  | 'description'
  | 'author'
  | 'published'
  | 'language'
  | 'site'
  | 'image';

/** A single piece of metadata with its origin and a confidence score. */
export interface MetadataClaim {
  key: MetadataClaimKey;
  value: string | null;
  source: string;
  confidence: number;
}

/** Metadata layer of a document profile: an immutable claim list. */
export interface DocumentMetadata {
  claims: readonly MetadataClaim[];
}

/**
 * Complete profile for one extracted document.
 *
 * `resources`, `diagnostics`, and `provenance` are intentionally empty
 * placeholder collections; later Stories will flesh them out.
 */
export interface DocumentProfile {
  /** Data-contract schema version (RFC-3103 Story C); independent of the NPM version. */
  readonly schemaVersion: Readonly<ProfileSchemaVersion>;
  metadata: DocumentMetadata;
  content: import('./nodes').ProfileNode;
  resources: readonly [];
  diagnostics: readonly [];
  provenance: readonly [];
}

/** Read-only view returned by the profile factory. */
export type FrozenDocumentProfile = Readonly<DocumentProfile>;

/** Code-unit string ordering (locale-independent, deterministic). */
function compareStrings(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic claim ordering: key, then source, then value. */
function compareClaims(a: MetadataClaim, b: MetadataClaim): number {
  const byKey = compareStrings(a.key, b.key);
  if (byKey !== 0) return byKey;
  const bySource = compareStrings(a.source, b.source);
  if (bySource !== 0) return bySource;
  return compareStrings(a.value, b.value);
}

/**
 * Build a deeply frozen `DocumentProfile`.
 *
 * Claims are copied, sorted by (key, source, value), and frozen — both the
 * claim objects and the claim list. The profile object itself and its empty
 * `resources` / `diagnostics` / `provenance` collections are frozen too, so
 * the returned profile is fully immutable.
 */
export function createDocumentProfile(
  metadata: DocumentMetadata,
  content: ProfileNode,
): FrozenDocumentProfile {
  const claims: readonly MetadataClaim[] = Object.freeze(
    metadata.claims
      .map((claim): MetadataClaim => ({ ...claim }))
      .sort(compareClaims)
      .map((claim) => Object.freeze(claim)),
  );

  const frozenMetadata: DocumentMetadata = Object.freeze({ claims });
  const frozenProfile: DocumentProfile = Object.freeze({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    metadata: frozenMetadata,
    content,
    resources: Object.freeze([]) as readonly [],
    diagnostics: Object.freeze([]) as readonly [],
    provenance: Object.freeze([]) as readonly [],
  });
  return frozenProfile;
}

/**
 * Serialize a profile to a stable JSON string.
 *
 * Stability is guaranteed by re-sorting claims into the canonical order
 * before stringification, so two profiles with equal content always produce
 * byte-identical JSON regardless of input claim order.
 */
export function serializeDocumentProfile(profile: Readonly<DocumentProfile>): string {
  const canonical = {
    schemaVersion: {
      major: profile.schemaVersion.major,
      minor: profile.schemaVersion.minor,
    },
    metadata: {
      claims: profile.metadata.claims
        .map((claim): MetadataClaim => ({ ...claim }))
        .sort(compareClaims),
    },
    content: profile.content,
    resources: [],
    diagnostics: [],
    provenance: [],
  };
  return JSON.stringify(canonical);
}
