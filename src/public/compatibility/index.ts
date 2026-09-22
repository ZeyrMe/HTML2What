/**
 * RFC-5303 — public compatibility surface (Stories A/B/C).
 *
 * DOM-free, dependency-free version-contract module:
 * - `manifest` — compatibility manifest types, current manifest, and a
 *   fail-closed create/parse/serialize triple.
 * - `classifier` — explicit version-change → release-bump table.
 * - `gate` — fail-closed pre-validation gates for Profiles and rule packages.
 * - `migration-guide` — pure-text migration guide template/renderer.
 *
 * Nothing here touches the DOM, host globals, or the engine runtime.
 */

export {
	COMPATIBILITY_MANIFEST_FIELDS,
	CURRENT_COMPATIBILITY_MANIFEST,
	createCompatibilityManifest,
	parseCompatibilityManifest,
	serializeCompatibilityManifest,
	type CompatibilityManifest,
	type CompatibilityManifestError,
	type CompatibilityManifestErrorReason,
	type CompatibilityManifestResult,
	type ExporterCapabilityVersion,
	type PackageVersion,
	type ProfileSchemaRange,
} from './manifest';

export {
	classifyVersionChange,
	classifyVersionChanges,
	type VersionChange,
	type VersionChangeClassification,
	type VersionImpact,
	type DeclaredVersionChangeKind,
	type VersionChangeKind,
	type VersionChangeSummary,
} from './classifier';

export {
	checkCompatibility,
	checkProfileCompatibility,
	checkRulePackageCompatibility,
	type CompatibilityError,
	type CompatibilityErrorCode,
	type CompatibilityInput,
	type CompatibilityInputKind,
	type CompatibilityResult,
} from './gate';

export {
	COMPATIBILITY_MIGRATION_GUIDE_TEMPLATE,
	renderCompatibilityMigrationGuide,
	type MigrationGuideInput,
} from './migration-guide';
