/**
 * RFC-5303 — migration guide template.
 *
 * Pure text/data only: a stable plain-text template and a renderer that
 * combines manifest versions with classified change reasons. No DOM, no
 * host globals, no runtime package deps.
 */

import type { CompatibilityManifest } from './manifest';
import type { VersionChangeSummary } from './classifier';

/** Stable plain-text migration guide template. `%s` placeholders are positional. */
export const COMPATIBILITY_MIGRATION_GUIDE_TEMPLATE: string = [
	'# Migration guide: %fromVersion -> %toVersion',
	'',
	'Required release bump: %release',
	'',
	'## Compatibility dimensions',
	'- Profile schema: %profileSchema',
	'- Handler ABI: %handlerAbi',
	'- Rule compiler ABI: %ruleCompilerAbi',
	'- Rule engine ABI: %ruleEngineAbi',
	'- Exporter capability version: %exporterCapabilityVersion',
	'',
	'## Breaking changes',
	'%breakingChanges',
	'',
	'## Migration steps',
	'1. Read the breaking changes above and map each one to your usage.',
	'2. If the Profile schema major changed, re-validate stored Profiles.',
	'3. If any ABI changed, recompile rule packages against the new engine.',
	'4. Re-run your test suite; default output changes require golden updates.',
].join('\n');

/** Input for {@link renderCompatibilityMigrationGuide}. */
export interface MigrationGuideInput {
	readonly fromVersion: string;
	readonly toVersion: string;
	readonly manifest: CompatibilityManifest;
	readonly summary: VersionChangeSummary;
}

/**
 * Render a migration guide as plain text from a manifest and a change
 * summary. Non-breaking summaries list "(none)" under breaking changes.
 */
export function renderCompatibilityMigrationGuide(
	input: MigrationGuideInput,
): string {
	const { manifest, summary } = input;
	const breakingText =
		summary.impact === 'major' && summary.reasons.length > 0
			? summary.reasons.map((reason) => `- ${reason}`).join('\n')
			: '- (none)';
	return COMPATIBILITY_MIGRATION_GUIDE_TEMPLATE.replace(
		'%fromVersion',
		input.fromVersion,
	)
		.replace('%toVersion', input.toVersion)
		.replace('%release', summary.release)
		.replace(
			'%profileSchema',
			`${manifest.profileSchema.major}.${manifest.profileSchema.minor} (>= ${manifest.profileSchema.major}.${manifest.profileSchema.minCompatibleMinor})`,
		)
		.replace('%handlerAbi', String(manifest.handlerAbi))
		.replace('%ruleCompilerAbi', String(manifest.ruleCompilerAbi))
		.replace('%ruleEngineAbi', String(manifest.ruleEngineAbi))
		.replace(
			'%exporterCapabilityVersion',
			`${manifest.exporterCapabilityVersion.major}.${manifest.exporterCapabilityVersion.minor}`,
		)
		.replace('%breakingChanges', breakingText);
}
