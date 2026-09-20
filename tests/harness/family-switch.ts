/**
 * RFC-4401 Story C — family switch and legacy deletion gate for the
 * rule-family migration harness.
 *
 * Story A pinned the family fixture manifest; Story B built the fail-closed
 * old/new dual-run diff report. Story C decides, on top of both, *when* a
 * family may select the new path and *when* the legacy implementation may be
 * deleted.
 *
 * Boundary (same as Stories A/B): `tests/harness/` is migration-only
 * tooling. It never enters the runtime bundle, never imports runtime
 * modules, and stays pure: no filesystem, no network, no clock, no host
 * globals, no DOM. Callers hand over the Story B reports and the manifest as
 * plain data and get a decision back as plain data.
 *
 * Story C invariants (all fail-closed):
 * - Three migration-only modes: `legacy` (always safe), `shadow` (execute
 *   the new path but never affect the result — the selected result is always
 *   the legacy one), and `new` (select the new path as default). Anything
 *   else is an unknown mode and rejects.
 * - Switching to `new` requires: the family is covered by the Story A
 *   manifest, a Story B report exists for *every* manifest fixture of that
 *   family, and every report is `ok: true` with zero unexplained diffs. Any
 *   missing report, any `ok: false`, any unexplained diff, any wrong
 *   family/fixture, any validation issue — no switch. Fail-closed, always.
 * - Rollback to `legacy` is always available, immediate, and gate-free
 *   (that is the entire point of the migration flag). It produces a fresh
 *   state; it never mutates.
 * - The legacy deletion gate additionally requires the family to already be
 *   switched to `new` and the migration flag to **not** appear in the public
 *   user API surface (injected as plain data). A migration-only flag that
 *   leaks into the public API blocks deletion, because deleting legacy would
 *   strand a documented flag.
 * - Privacy: decisions carry only fixture paths, counts and typed issue
 *   codes. No raw page content, no absolute paths, no timestamps — Story B
 *   already guarantees reports carry only hashes/counts, and this module
 *   never widens that.
 */

import {
	FAMILY_FIXTURE_FAMILIES,
	readFamilyFixtureManifest,
	type FamilyFixtureEntry,
	type FamilyFixtureFamily
} from './family-fixture-manifest.ts';
import {
	FAMILY_MIGRATION_REPORT_SCHEMA_VERSION,
	validateMigrationReportArtifact,
	type FamilyMigrationReport
} from './family-migration-diff.ts';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Closed set of migration-only switch modes. `shadow` runs the new path for
 * comparison only; it can never change the selected result.
 */
export const FAMILY_SWITCH_MODES = Object.freeze(['legacy', 'shadow', 'new'] as const);

/** One migration-only switch mode. Never a public user-facing option. */
export type FamilySwitchMode = (typeof FAMILY_SWITCH_MODES)[number];

/** Which path's result is actually selected for production output. */
export type FamilySelectedPath = 'legacy' | 'new';

/** Current per-family switch state, held by the caller as plain data. */
export interface FamilySwitchState {
	/**
	 * Effective mode per family. Families without an entry are implicitly
	 * `legacy`. Unknown families or modes in the state reject fail-closed.
	 */
	readonly modes: Readonly<Partial<Record<FamilyFixtureFamily, FamilySwitchMode>>>;
}

/** Closed set of Story C issue codes (stable, golden-testable). */
export type FamilySwitchIssueCode =
	| 'input-not-object'
	| 'unknown-input-field'
	| 'unknown-family'
	| 'unknown-mode'
	| 'family-not-in-manifest'
	| 'missing-family-report'
	| 'report-not-ok'
	| 'report-unexplained-diffs'
	| 'report-family-mismatch'
	| 'report-invalid'
	| 'shadow-cannot-affect-result'
	| 'family-not-switched'
	| 'flag-exposed-as-public-api';

/** One typed Story C issue, mirroring the Story A/B issue shape. */
export interface FamilySwitchIssue {
	readonly code: FamilySwitchIssueCode;
	/** Deterministic detail; never contains raw page content or absolute paths. */
	readonly message: string;
	/** Fixture path of the offending report ('' for request-level issues). */
	readonly fixturePath: string;
}

/** Successful switch decision. */
export interface FamilySwitchDecision {
	readonly family: FamilyFixtureFamily;
	/** The requested migration-only mode. */
	readonly mode: FamilySwitchMode;
	/** The path whose result is selected: always `legacy` under legacy/shadow. */
	readonly selectedPath: FamilySelectedPath;
	/** True only under shadow mode: new path runs, result unaffected. */
	readonly shadowActive: boolean;
}

/** Fail-closed switch result. */
export type FamilySwitchResult =
	| { readonly ok: true; readonly decision: FamilySwitchDecision }
	| { readonly ok: false; readonly issues: readonly FamilySwitchIssue[] };

/** Fail-closed legacy-deletion-gate result. */
export type FamilyDeletionGateResult =
	| { readonly ok: true; readonly deletable: true; readonly family: FamilyFixtureFamily }
	| { readonly ok: false; readonly issues: readonly FamilySwitchIssue[] };

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFamilyFixtureFamily(value: unknown): value is FamilyFixtureFamily {
	return (
		typeof value === 'string' && (FAMILY_FIXTURE_FAMILIES as readonly string[]).includes(value)
	);
}

function isFamilySwitchMode(value: unknown): value is FamilySwitchMode {
	return typeof value === 'string' && (FAMILY_SWITCH_MODES as readonly string[]).includes(value);
}

function manifestFixturesForFamily(
	family: FamilyFixtureFamily,
	manifest: readonly FamilyFixtureEntry[]
): readonly FamilyFixtureEntry[] {
	return manifest.filter((entry) => entry.family === family);
}

/**
 * The Story C switch gate shared by `new` mode and the deletion gate: every
 * manifest fixture of the family must have a report, and every report must be
 * ok with zero unexplained diffs. Reports for fixtures outside the family's
 * manifest entries are rejected (wrong family/fixture). Fail-closed.
 */
function gateFamilyReports(
	family: FamilyFixtureFamily,
	reportsInput: unknown,
	manifest: readonly FamilyFixtureEntry[]
): readonly FamilySwitchIssue[] {
	const issues: FamilySwitchIssue[] = [];
	const reports = Array.isArray(reportsInput) ? reportsInput : undefined;
	if (reports === undefined) {
		return [
			{
				code: 'missing-family-report',
				message: 'Family switch requires the Story B dual-run reports as an array.',
				fixturePath: ''
			}
		];
	}

	const manifestEntries = manifestFixturesForFamily(family, manifest);
	if (manifestEntries.length === 0) {
		issues.push({
			code: 'family-not-in-manifest',
			message: `Family '${family}' has no Story A manifest fixtures; refusing to switch.`,
			fixturePath: ''
		});
		return issues;
	}

	// Story B strict schema/consistency validation first: every report must be
	// a well-formed, internally consistent Story B artifact. A report that
	// merely *claims* `ok: true` with `summary.unexplained: 0` but carries a
	// malformed diff entry is invalid and blocks the switch fail-closed.
	const validation = validateMigrationReportArtifact({
		schemaVersion: FAMILY_MIGRATION_REPORT_SCHEMA_VERSION,
		reports
	});
	if (!validation.ok) {
		for (const issue of validation.issues) {
			issues.push({
				code: 'report-invalid',
				message: `Story B report failed strict validation (${issue.code}): ${issue.message}`,
				fixturePath: issue.fixturePath
			});
		}
		return issues;
	}

	const reportsByPath = new Map<string, unknown>();
	for (const report of reports) {
		if (!isRecord(report) || typeof report['fixturePath'] !== 'string') {
			issues.push({
				code: 'missing-family-report',
				message: 'Every report must be a Story B report with a fixturePath.',
				fixturePath: ''
			});
			continue;
		}
		if (reportsByPath.has(report['fixturePath'])) {
			issues.push({
				code: 'missing-family-report',
				message: `Report for '${report['fixturePath']}' appears more than once.`,
				fixturePath: report['fixturePath']
			});
			continue;
		}
		reportsByPath.set(report['fixturePath'], report);
	}

	for (const entry of manifestEntries) {
		const report = reportsByPath.get(entry.fixturePath);
		if (report === undefined) {
			issues.push({
				code: 'missing-family-report',
				message: `Fixture '${entry.fixturePath}' has no Story B dual-run report; refusing to switch.`,
				fixturePath: entry.fixturePath
			});
			continue;
		}
		if (!isRecord(report)) {
			issues.push({
				code: 'missing-family-report',
				message: `Fixture '${entry.fixturePath}' has no valid Story B dual-run report; refusing to switch.`,
				fixturePath: entry.fixturePath
			});
			continue;
		}
		if (report['schemaVersion'] !== FAMILY_MIGRATION_REPORT_SCHEMA_VERSION) {
			issues.push({
				code: 'report-invalid',
				message: `Report for '${entry.fixturePath}' must carry schemaVersion ${FAMILY_MIGRATION_REPORT_SCHEMA_VERSION}; refusing a forged or stale report.`,
				fixturePath: entry.fixturePath
			});
			continue;
		}
		if (report['family'] !== family) {
			issues.push({
				code: 'report-family-mismatch',
				message: `Report for '${entry.fixturePath}' claims family '${String(report['family'])}', not '${family}'.`,
				fixturePath: entry.fixturePath
			});
			continue;
		}
		if (report['ok'] !== true) {
			issues.push({
				code: 'report-not-ok',
				message: `Report for '${entry.fixturePath}' is not ok (unexplained or invalid diffs); refusing to switch.`,
				fixturePath: entry.fixturePath
			});
		}
		const summary = report['summary'];
		const unexplained = isRecord(summary) ? summary['unexplained'] : undefined;
		if (unexplained !== 0) {
			issues.push({
				code: 'report-unexplained-diffs',
				message: `Report for '${entry.fixturePath}' has unexplained diffs (${String(unexplained)}); refusing to switch.`,
				fixturePath: entry.fixturePath
			});
		}
	}

	for (const path of reportsByPath.keys()) {
		if (!manifestEntries.some((entry) => entry.fixturePath === path)) {
			issues.push({
				code: 'report-family-mismatch',
				message: `Report for '${path}' does not belong to family '${family}' manifest fixtures.`,
				fixturePath: path
			});
		}
	}

	return issues;
}

// ---------------------------------------------------------------------------
// Family switch (migration-only, tests/harness-local)
// ---------------------------------------------------------------------------

const SWITCH_INPUT_FIELDS = ['family', 'mode', 'reports'] as const;

/**
 * Resolve one family switch request against the migration gate.
 *
 * - `legacy`: always allowed (subject to a known family); selects legacy.
 * - `shadow`: always allowed (subject to a known family); the new path may
 *   run for comparison, but `selectedPath` stays `legacy` — shadow can never
 *   affect the result, and this module enforces that structurally by never
 *   emitting `selectedPath: 'new'` under shadow.
 * - `new`: gated on manifest coverage plus all Story B reports ok with zero
 *   unexplained diffs (see {@link gateFamilyReports}). Anything else fails
 *   closed with typed issues and no decision.
 */
export function resolveFamilySwitch(
	input: unknown,
	manifest: readonly FamilyFixtureEntry[] = readFamilyFixtureManifest()
): FamilySwitchResult {
	if (!isRecord(input)) {
		return {
			ok: false,
			issues: [
				{
					code: 'input-not-object',
					message: 'Family switch request must be a plain object.',
					fixturePath: ''
				}
			]
		};
	}
	const issues: FamilySwitchIssue[] = [];
	for (const key of Object.keys(input)) {
		if (!(SWITCH_INPUT_FIELDS as readonly string[]).includes(key)) {
			issues.push({
				code: 'unknown-input-field',
				message: `Family switch request field '${key}' is not part of the closed schema.`,
				fixturePath: ''
			});
		}
	}

	const family = input['family'];
	if (!isFamilyFixtureFamily(family)) {
		issues.push({
			code: 'unknown-family',
			message: `Family switch request must declare one of: ${FAMILY_FIXTURE_FAMILIES.join(', ')}.`,
			fixturePath: ''
		});
	}

	const mode = input['mode'];
	if (!isFamilySwitchMode(mode)) {
		issues.push({
			code: 'unknown-mode',
			message: `Family switch request mode must be one of: ${FAMILY_SWITCH_MODES.join(', ')}.`,
			fixturePath: ''
		});
	}

	if (issues.length > 0 || !isFamilyFixtureFamily(family) || !isFamilySwitchMode(mode)) {
		return { ok: false, issues };
	}

	if (mode === 'new') {
		const gateIssues = gateFamilyReports(family, input['reports'], manifest);
		if (gateIssues.length > 0) {
			return { ok: false, issues: gateIssues };
		}
		// Structural shadow guarantee: only `new` mode ever selects the new path.
		return {
			ok: true,
			decision: Object.freeze({
				family,
				mode,
				selectedPath: 'new',
				shadowActive: false
			})
		};
	}

	// legacy and shadow both select the legacy result; shadow additionally
	// records that the new path runs without affecting output.
	return {
		ok: true,
		decision: Object.freeze({
			family,
			mode,
			selectedPath: 'legacy',
			shadowActive: mode === 'shadow'
		})
	};
}

// ---------------------------------------------------------------------------
// Fast rollback
// ---------------------------------------------------------------------------

/**
 * Immediate, gate-free rollback of one family to `legacy`. Always succeeds
 * for a known family and known prior state — rollback must never be blocked
 * by a report or gate. Returns a fresh state; the input state is untouched.
 */
export function rollbackFamilyToLegacy(
	state: unknown,
	family: unknown
): { ok: true; state: FamilySwitchState } | { ok: false; issues: readonly FamilySwitchIssue[] } {
	if (!isRecord(state) || !isRecord(state['modes'])) {
		return {
			ok: false,
			issues: [
				{
					code: 'input-not-object',
					message: 'Rollback requires a FamilySwitchState with a modes record.',
					fixturePath: ''
				}
			]
		};
	}
	for (const key of Object.keys(state)) {
		if (key !== 'modes') {
			return {
				ok: false,
				issues: [
					{
						code: 'unknown-input-field',
						message: `Rollback state field '${key}' is not part of the closed schema; refusing a tampered state.`,
						fixturePath: ''
					}
				]
			};
		}
	}
	for (const [key, value] of Object.entries(state['modes'])) {
		if (!isFamilyFixtureFamily(key) || !isFamilySwitchMode(value)) {
			return {
				ok: false,
				issues: [
					{
						code: 'unknown-family',
						message: `Rollback state contains unknown family/mode at '${key}'.`,
						fixturePath: ''
					}
				]
			};
		}
	}
	if (!isFamilyFixtureFamily(family)) {
		return {
			ok: false,
			issues: [
				{
					code: 'unknown-family',
					message: `Rollback target must be one of: ${FAMILY_FIXTURE_FAMILIES.join(', ')}.`,
					fixturePath: ''
				}
			]
		};
	}
	const modes: Partial<Record<FamilyFixtureFamily, FamilySwitchMode>> = {};
	for (const [key, value] of Object.entries(state['modes'])) {
		if (!isFamilyFixtureFamily(key) || !isFamilySwitchMode(value)) {
			return {
				ok: false,
				issues: [
					{
						code: 'unknown-family',
						message: `Rollback state contains unknown family/mode at '${key}'.`,
						fixturePath: ''
					}
				]
			};
		}
		modes[key] = value;
	}
	modes[family] = 'legacy';
	return { ok: true, state: Object.freeze({ modes: Object.freeze(modes) }) };
}

// ---------------------------------------------------------------------------
// Legacy deletion gate
// ---------------------------------------------------------------------------

const DELETION_INPUT_FIELDS = ['family', 'reports', 'flagExportNames', 'publicApiExportNames'] as const;

/**
 * The legacy deletion gate: the legacy implementation of a family may only be
 * deleted when
 * 1. the family is already switched to `new` under the full Story C gate
 *    (manifest coverage, a report for every family fixture, all ok, zero
 *    unexplained diffs), and
 * 2. no migration flag export name appears in the injected public user API
 *    surface — the flag is migration-only and must never become a public
 *    user API (RFC-4401 acceptance).
 *
 * Fail-closed: any issue blocks deletion.
 */
export function checkLegacyDeletion(
	input: unknown,
	manifest: readonly FamilyFixtureEntry[] = readFamilyFixtureManifest()
): FamilyDeletionGateResult {
	if (!isRecord(input)) {
		return {
			ok: false,
			issues: [
				{
					code: 'input-not-object',
					message: 'Legacy deletion gate request must be a plain object.',
					fixturePath: ''
				}
			]
		};
	}
	const issues: FamilySwitchIssue[] = [];
	for (const key of Object.keys(input)) {
		if (!(DELETION_INPUT_FIELDS as readonly string[]).includes(key)) {
			issues.push({
				code: 'unknown-input-field',
				message: `Deletion gate request field '${key}' is not part of the closed schema.`,
				fixturePath: ''
			});
		}
	}

	const family = input['family'];
	if (!isFamilyFixtureFamily(family)) {
		issues.push({
			code: 'unknown-family',
			message: `Deletion gate request must declare one of: ${FAMILY_FIXTURE_FAMILIES.join(', ')}.`,
			fixturePath: ''
		});
		return { ok: false, issues };
	}

	const flagExportNames = input['flagExportNames'];
	if (!Array.isArray(flagExportNames) || !flagExportNames.every((n) => typeof n === 'string')) {
		issues.push({
			code: 'flag-exposed-as-public-api',
			message: 'flagExportNames must be an array of migration flag export name strings.',
			fixturePath: ''
		});
		return { ok: false, issues };
	}
	const publicApiExportNames = input['publicApiExportNames'];
	if (
		!Array.isArray(publicApiExportNames) ||
		!publicApiExportNames.every((n) => typeof n === 'string')
	) {
		issues.push({
			code: 'flag-exposed-as-public-api',
			message: 'publicApiExportNames must be an array of public API export name strings.',
			fixturePath: ''
		});
		return { ok: false, issues };
	}

	// Gate 1: the family must pass the full switch gate (equivalent to being
	// switched to `new`). `resolveFamilySwitch` already enforces manifest
	// coverage + all reports ok + zero unexplained diffs.
	const switchResult = resolveFamilySwitch(
		{ family, mode: 'new', reports: input['reports'] },
		manifest
	);
	if (!switchResult.ok) {
		return {
			ok: false,
			issues: [
				{
					code: 'family-not-switched',
					message: `Family '${family}' has not passed the switch gate; legacy cannot be deleted yet.`,
					fixturePath: ''
				},
				...switchResult.issues
			]
		};
	}

	// Gate 2: the migration flag must not be part of the public user API.
	for (const flag of flagExportNames as readonly string[]) {
		if ((publicApiExportNames as readonly string[]).includes(flag)) {
			issues.push({
				code: 'flag-exposed-as-public-api',
				message: `Migration flag '${flag}' appears in the public API surface; the flag must stay migration-only before legacy deletion.`,
				fixturePath: ''
			});
		}
	}

	if (issues.length > 0) {
		return { ok: false, issues };
	}
	return { ok: true, deletable: true, family };
}
