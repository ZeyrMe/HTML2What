/**
 * RFC-4401 Story B — old/new dual-run diff for the rule-family migration
 * harness.
 *
 * Story A (committed) pinned down the family fixture manifest: which fixtures
 * represent each family and which diff categories are pre-approved as
 * *explained* differences. Story B builds the comparison on top of it.
 *
 * Boundary (same as Story A): `tests/harness/` is migration-only tooling. It
 * never enters the runtime bundle and never imports runtime modules — the
 * only import is the Story A manifest module next to this file. Everything is
 * pure: no filesystem, no network, no clock, no host globals, no DOM. The
 * callers (tests, CI checker script) capture the old/new runs and hand the
 * captures over as plain data.
 *
 * Story B invariants:
 * - One dual-run input = one deterministic report. Classification is fixed:
 *   normalized DOM summary -> `structural`, Profile pure data -> `semantic`,
 *   diagnostics pure data -> `diagnostic`, Markdown -> `serialization`.
 *   Every reported difference carries one closed-set category; unknown
 *   categories cannot occur (closed set) and unknown *input fields* are
 *   rejected fail-closed.
 * - Privacy: full HTML, full Markdown and other sensitive page content never
 *   enter a report. Reports carry only stable hashes, byte lengths, counts
 *   and reviewed manifest reasons. No absolute paths, no timestamps, no raw
 *   text excerpts. Callers that need a bounded label must use
 *   {@link truncateForReport}.
 * - Explained vs unexplained: a difference is explained only when the Story A
 *   manifest entry for this exact fixture (and family) pre-approves its
 *   category with a reviewed reason. Any unexplained difference — or any
 *   validation issue — yields `ok: false` (fail-closed).
 * - Determinism: the same input produces a byte-identical serialized report
 *   (canonical JSON, sorted keys where input order is not meaningful, fixed
 *   category ordering). Repeated runs never diverge.
 * - Read-only with respect to expected output: this module never writes, and
 *   the serialization helpers only *produce* artifact strings; persisting
 *   them is the CI checker's explicit `--write-artifact` action, which never
 *   touches `tests/expected/`.
 */

import {
	FAMILY_DIFF_CATEGORIES,
	FAMILY_FIXTURE_FAMILIES,
	readFamilyFixtureManifest,
	type FamilyDiffCategory,
	type FamilyFixtureEntry,
	type FamilyFixtureFamily
} from './family-fixture-manifest.ts';

// ---------------------------------------------------------------------------
// Input vocabulary (pure data captured from one old/new dual run)
// ---------------------------------------------------------------------------

/** Schema version of the report artifact; bump on breaking changes. */
export const FAMILY_MIGRATION_REPORT_SCHEMA_VERSION = 1;

/**
 * Deterministic summary of one run's *normalized DOM*. Pure data produced by
 * the caller's summarizer (the harness stays DOM-free): element counts keyed
 * by lower-case tag name plus total text length. Closed shape — unknown
 * fields are rejected.
 */
export interface MigrationDomSummary {
	/** Element counts by tag name (e.g. `{ p: 4, img: 2 }`). */
	readonly elementCounts: Readonly<Record<string, number>>;
	/** Total character length of text content. */
	readonly textLength: number;
}

/** One side of a dual run: everything the diff needs, as plain data. */
export interface MigrationRunCapture {
	/** Normalized DOM summary (closed shape, see {@link MigrationDomSummary}). */
	readonly domSummary: MigrationDomSummary;
	/**
	 * Profile as pure data (the caller's plain-data Profile snapshot). Treated
	 * as opaque canonical data: any JSON-plain value is accepted, nothing is
	 * interpreted, and no field of it is ever copied into a report.
	 */
	readonly profile: unknown;
	/**
	 * Diagnostics as pure data (aggregated diagnostics payload). Same opaque
	 * treatment as `profile`.
	 */
	readonly diagnostics: unknown;
	/** Full Markdown output of this run. Never copied into a report. */
	readonly markdown: string;
}

/**
 * Fail-closed input envelope for {@link buildFamilyMigrationReport}. Exactly
 * these fields are accepted; anything else is an issue.
 */
export interface FamilyMigrationDiffInput {
	/** Fixture path relative to the repository root (must be in the manifest). */
	readonly fixturePath: string;
	/** Family the dual run belongs to (must match the manifest entry). */
	readonly family: FamilyFixtureFamily;
	/** The legacy-path capture. */
	readonly old: MigrationRunCapture;
	/** The new-path capture for the very same fixture. */
	readonly new: MigrationRunCapture;
}

/** Closed set of Story B validation issue codes (stable, golden-testable). */
export type MigrationDiffIssueCode =
	| 'input-not-object'
	| 'unknown-input-field'
	| 'invalid-fixture-path'
	| 'unknown-family'
	| 'manifest-entry-not-found'
	| 'manifest-family-mismatch'
	| 'run-not-object'
	| 'run-unknown-field'
	| 'dom-summary-not-object'
	| 'dom-summary-unknown-field'
	| 'dom-summary-invalid-counts'
	| 'dom-summary-invalid-text-length'
	| 'capture-not-plain-data'
	| 'capture-invalid-markdown'
	| 'artifact-not-object'
	| 'artifact-unknown-field'
	| 'artifact-invalid-schema-version'
	| 'artifact-invalid-field'
	| 'artifact-inconsistent';

/** One typed Story B issue, mirroring the Story A issue shape. */
export interface MigrationDiffIssue {
	readonly code: MigrationDiffIssueCode;
	/** Deterministic detail; never contains raw page content. */
	readonly message: string;
	/** Fixture path of the offending input ('' for artifact-level issues). */
	readonly fixturePath: string;
}

/** Stable content digest: hash + length only. No content, ever. */
export interface MigrationDigest {
	/** 16 hex chars of the FNV-style stable hash of the canonical form. */
	readonly hash: string;
	/** Length of the canonical serialization, in UTF-16 code units. */
	readonly byteLength: number;
}

/** One classified difference between the old and new captures. */
export interface MigrationDiffEntry {
	/** Closed-set category of the differing dimension. */
	readonly category: FamilyDiffCategory;
	/** `'explained'` only when the manifest pre-approves this category. */
	readonly status: 'explained' | 'unexplained';
	/** Reviewed manifest reason when explained, else `null`. */
	readonly reason: string | null;
	/** Digest of the old capture's dimension. */
	readonly oldDigest: MigrationDigest;
	/** Digest of the new capture's dimension. */
	readonly newDigest: MigrationDigest;
}

/** Aggregate counts over the diff list. */
export interface MigrationDiffSummary {
	readonly totalDiffs: number;
	readonly explained: number;
	readonly unexplained: number;
	/** Per-category diff counts in fixed closed-set order. */
	readonly byCategory: Readonly<Record<FamilyDiffCategory, number>>;
}

/** Deterministic dual-run report. Serializable via {@link serializeMigrationReports}. */
export interface FamilyMigrationReport {
	readonly schemaVersion: number;
	readonly fixturePath: string;
	readonly family: FamilyFixtureFamily;
	/** Whether the Story A manifest has an entry for this fixture+family. */
	readonly manifestMatched: boolean;
	/** True only when every difference is explained (or there are none). */
	readonly ok: boolean;
	readonly summary: MigrationDiffSummary;
	readonly diffs: readonly MigrationDiffEntry[];
}

/** Fail-closed build result. */
export type FamilyMigrationReportResult =
	| { readonly ok: true; readonly report: FamilyMigrationReport }
	| { readonly ok: false; readonly issues: readonly MigrationDiffIssue[] };

// ---------------------------------------------------------------------------
// Canonicalization, stable hashing and deterministic truncation
// ---------------------------------------------------------------------------

/**
 * Deterministic truncation for report-safe labels: bounds length, strips
 * control characters and collapses whitespace. Use only for short non-content
 * labels (paths, ids); never use it to smuggle page content into a report.
 */
export function truncateForReport(value: string, maxLength = 64): string {
	const stripped = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
	if (stripped.length <= maxLength) {
		return stripped;
	}
	return `${stripped.slice(0, maxLength)}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Guard: JSON-plain data only (string/number/boolean/null/array/plain object,
 * finite numbers, no `undefined` values, no class instances, no DOM nodes).
 * Anything else fails closed — canonicalization must never silently drop or
 * coerce fields.
 */
function isPlainData(value: unknown): boolean {
	if (
		value === null ||
		typeof value === 'string' ||
		typeof value === 'boolean'
	) {
		return true;
	}
	if (typeof value === 'number') {
		return Number.isFinite(value);
	}
	if (Array.isArray(value)) {
		return value.every(isPlainData);
	}
	if (isRecord(value)) {
		return Object.values(value).every(isPlainData);
	}
	return false;
}

/**
 * Canonical serialization: object keys sorted, no insignificant whitespace,
 * deterministic number formatting. Two structurally equal plain-data values
 * always canonicalize to the same string regardless of key insertion order.
 */
export function canonicalizePlainData(value: unknown): string {
	return serializeCanonical(value);
}

function serializeCanonical(value: unknown): string {
	if (value === null) {
		return 'null';
	}
	switch (typeof value) {
		case 'string':
			return JSON.stringify(value);
		case 'number':
			return Number.isFinite(value) ? String(value) : 'null';
		case 'boolean':
			return value ? 'true' : 'false';
		case 'object': {
			if (Array.isArray(value)) {
				return `[${value.map(serializeCanonical).join(',')}]`;
			}
			const keys = Object.keys(value).sort();
			const parts: string[] = [];
			for (const key of keys) {
				const entry = (value as Record<string, unknown>)[key];
				if (entry === undefined) {
					continue; // plain-data guard already rejects undefined holders
				}
				parts.push(`${JSON.stringify(key)}:${serializeCanonical(entry)}`);
			}
			return `{${parts.join(',')}}`;
		}
		default:
			return 'null';
	}
}

/**
 * Stable, dependency-free hash (two independent FNV-1a lanes over the input,
 * 16 hex chars). Not cryptographic — it exists so reports never carry
 * content while remaining comparable and deterministic across runs.
 */
export function stableHash(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x01000193;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		a ^= code;
		a = Math.imul(a, 0x01000193) >>> 0;
		b ^= (code + i) & 0xffff;
		b = Math.imul(b, 0x85ebca6b) >>> 0;
	}
	return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Digest of a plain-data value: stable hash + canonical length. No content. */
export function digestPlainData(value: unknown): MigrationDigest {
	const canonical = serializeCanonical(value);
	return Object.freeze({ hash: stableHash(canonical), byteLength: canonical.length });
}

// ---------------------------------------------------------------------------
// Fail-closed input validation
// ---------------------------------------------------------------------------

const RUN_FIELDS = ['domSummary', 'profile', 'diagnostics', 'markdown'] as const;
const INPUT_FIELDS = ['fixturePath', 'family', 'old', 'new'] as const;
const DOM_SUMMARY_FIELDS = ['elementCounts', 'textLength'] as const;

function hasOnlyFields(
	value: Record<string, unknown>,
	allowed: readonly string[],
	pushIssue: (code: MigrationDiffIssueCode, message: string) => void,
	label: string
): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			pushIssue(
				'unknown-input-field',
				`${label} field '${key}' is not part of the closed dual-run input schema.`
			);
		}
	}
}

function validateDomSummary(
	value: unknown,
	pushIssue: (code: MigrationDiffIssueCode, message: string) => void
): void {
	if (!isRecord(value)) {
		pushIssue('dom-summary-not-object', 'domSummary must be a plain object.');
		return;
	}
	for (const key of Object.keys(value)) {
		if (!(DOM_SUMMARY_FIELDS as readonly string[]).includes(key)) {
			pushIssue(
				'dom-summary-unknown-field',
				`domSummary field '${key}' is not part of the closed summary schema.`
			);
		}
	}
	const elementCounts = value['elementCounts'];
	if (
		!isRecord(elementCounts) ||
		!Object.entries(elementCounts).every(
			([tag, count]) =>
				typeof tag === 'string' &&
				tag === tag.toLowerCase() &&
				tag.length > 0 &&
				typeof count === 'number' &&
				Number.isInteger(count) &&
				count >= 0
		)
	) {
		pushIssue(
			'dom-summary-invalid-counts',
			'domSummary.elementCounts must map non-empty lower-case tag names to non-negative integers.'
		);
	}
	const textLength = value['textLength'];
	if (typeof textLength !== 'number' || !Number.isInteger(textLength) || textLength < 0) {
		pushIssue(
			'dom-summary-invalid-text-length',
			'domSummary.textLength must be a non-negative integer.'
		);
	}
}

function validateRunCapture(
	value: unknown,
	side: 'old' | 'new',
	pushIssue: (code: MigrationDiffIssueCode, message: string) => void
): void {
	if (!isRecord(value)) {
		pushIssue('run-not-object', `The '${side}' capture must be a plain object.`);
		return;
	}
	for (const key of Object.keys(value)) {
		if (!(RUN_FIELDS as readonly string[]).includes(key)) {
			pushIssue(
				'run-unknown-field',
				`The '${side}' capture field '${key}' is not part of the closed capture schema.`
			);
		}
	}
	validateDomSummary(value['domSummary'], pushIssue);
	for (const field of ['profile', 'diagnostics'] as const) {
		if (value[field] !== undefined && !isPlainData(value[field])) {
			pushIssue(
				'capture-not-plain-data',
				`The '${side}' capture '${field}' must be JSON-plain data (no undefined, NaN, class instances or DOM nodes).`
			);
		}
	}
	const markdown = value['markdown'];
	if (typeof markdown !== 'string') {
		pushIssue('capture-invalid-markdown', `The '${side}' capture 'markdown' must be a string.`);
	}
}

function isFamilyFixtureFamily(value: unknown): value is FamilyFixtureFamily {
	return (
		typeof value === 'string' && (FAMILY_FIXTURE_FAMILIES as readonly string[]).includes(value)
	);
}

// ---------------------------------------------------------------------------
// Report building
// ---------------------------------------------------------------------------

/**
 * Build the dual-run diff report. Fail-closed: any validation issue yields
 * `{ ok: false }` and no report. Differences are classified into the four
 * closed categories (DOM summary -> structural, Profile -> semantic,
 * diagnostics -> diagnostic, Markdown -> serialization) and are explained only
 * when the manifest entry for this fixture pre-approves the category.
 */
export function buildFamilyMigrationReport(
	input: unknown,
	manifest: readonly FamilyFixtureEntry[] = readFamilyFixtureManifest()
): FamilyMigrationReportResult {
	const issues: MigrationDiffIssue[] = [];
	let issueFixturePath = '';
	const pushIssue = (code: MigrationDiffIssueCode, message: string): void => {
		issues.push({ code, message, fixturePath: issueFixturePath });
	};

	if (!isRecord(input)) {
		return {
			ok: false,
			issues: [
				{
					code: 'input-not-object',
					message: 'Dual-run input must be a plain object.',
					fixturePath: ''
				}
			]
		};
	}
	hasOnlyFields(input, INPUT_FIELDS, pushIssue, 'Dual-run input');

	const fixturePath = input['fixturePath'];
	const entryLabel =
		typeof fixturePath === 'string' && fixturePath.length > 0 ? fixturePath : '<missing path>';
	issueFixturePath = entryLabel;

	if (typeof fixturePath !== 'string' || fixturePath.length === 0) {
		pushIssue('invalid-fixture-path', 'Dual-run input must declare a non-empty fixture path.');
	}
	const family = input['family'];
	if (!isFamilyFixtureFamily(family)) {
		pushIssue(
			'unknown-family',
			`Dual-run input must declare one of the known families: ${FAMILY_FIXTURE_FAMILIES.join(', ')}.`
		);
	}

	const manifestEntry = manifest.find((entry) => entry.fixturePath === fixturePath);
	let manifestMatched = manifestEntry !== undefined;
	if (manifestEntry === undefined) {
		pushIssue(
			'manifest-entry-not-found',
			`Fixture '${entryLabel}' is not covered by the Story A manifest; refuse to report open.`
		);
		manifestMatched = false;
	} else if (family !== undefined && manifestEntry.family !== family) {
		pushIssue(
			'manifest-family-mismatch',
			`Fixture '${entryLabel}' belongs to family '${manifestEntry.family}' in the manifest, not '${family}'.`
		);
		manifestMatched = false;
	}

	validateRunCapture(input['old'], 'old', pushIssue);
	validateRunCapture(input['new'], 'new', pushIssue);

	if (issues.length > 0 || manifestEntry === undefined || family === undefined) {
		return { ok: false, issues };
	}
	// Re-bind via the matched manifest entry, which is already typed string/family.
	const validFixturePath: string = manifestEntry.fixturePath;
	const validFamily: FamilyFixtureFamily = manifestEntry.family;

	const oldCapture = input['old'] as MigrationRunCapture;
	const newCapture = input['new'] as MigrationRunCapture;

	const dimensions: readonly {
		readonly category: FamilyDiffCategory;
		readonly oldValue: unknown;
		readonly newValue: unknown;
	}[] = [
		{ category: 'structural', oldValue: oldCapture.domSummary, newValue: newCapture.domSummary },
		{ category: 'semantic', oldValue: oldCapture.profile, newValue: newCapture.profile },
		{
			category: 'diagnostic',
			oldValue: oldCapture.diagnostics,
			newValue: newCapture.diagnostics
		},
		{
			category: 'serialization',
			oldValue: oldCapture.markdown,
			newValue: newCapture.markdown
		}
	];

	const allowed = new Map(
		manifestEntry.allowedDifferences.map((difference) => [difference.category, difference.reason])
	);

	const diffs: MigrationDiffEntry[] = [];
	for (const dimension of dimensions) {
		const oldDigest = digestPlainData(dimension.oldValue);
		const newDigest = digestPlainData(dimension.newValue);
		if (oldDigest.hash === newDigest.hash && oldDigest.byteLength === newDigest.byteLength) {
			continue;
		}
		const allowedReason = allowed.get(dimension.category);
		diffs.push(
			Object.freeze({
				category: dimension.category,
				status: allowedReason === undefined ? 'unexplained' : 'explained',
				reason: allowedReason === undefined ? null : allowedReason,
				oldDigest,
				newDigest
			})
		);
	}

	// Fixed closed-set ordering: category order from the Story A vocabulary.
	const categoryOrder = new Map(
		FAMILY_DIFF_CATEGORIES.map((category, index) => [category, index] as const)
	);
	diffs.sort((a, b) => (categoryOrder.get(a.category) ?? 0) - (categoryOrder.get(b.category) ?? 0));

	const byCategory = Object.fromEntries(
		FAMILY_DIFF_CATEGORIES.map((category) => [category, 0] as const)
	) as Record<FamilyDiffCategory, number>;
	for (const diff of diffs) {
		byCategory[diff.category] += 1;
	}
	const explained = diffs.filter((diff) => diff.status === 'explained').length;
	const unexplained = diffs.length - explained;

	const report: FamilyMigrationReport = Object.freeze({
		schemaVersion: FAMILY_MIGRATION_REPORT_SCHEMA_VERSION,
		fixturePath: validFixturePath,
		family: validFamily,
		manifestMatched,
		ok: unexplained === 0,
		summary: Object.freeze({
			totalDiffs: diffs.length,
			explained,
			unexplained,
			byCategory: Object.freeze(byCategory)
		}),
		diffs: Object.freeze(diffs)
	});

	return { ok: true, report };
}


// ---------------------------------------------------------------------------
// Artifact serialization and fail-closed artifact validation
// ---------------------------------------------------------------------------

const REPORT_FIELDS = [
	'schemaVersion',
	'fixturePath',
	'family',
	'manifestMatched',
	'ok',
	'summary',
	'diffs'
] as const;
const DIFF_FIELDS = ['category', 'status', 'reason', 'oldDigest', 'newDigest'] as const;
const SUMMARY_FIELDS = ['totalDiffs', 'explained', 'unexplained', 'byCategory'] as const;
const DIGEST_FIELDS = ['hash', 'byteLength'] as const;

function reportToPlain(report: FamilyMigrationReport): Record<string, unknown> {
	return {
		schemaVersion: report.schemaVersion,
		fixturePath: report.fixturePath,
		family: report.family,
		manifestMatched: report.manifestMatched,
		ok: report.ok,
		summary: {
			totalDiffs: report.summary.totalDiffs,
			explained: report.summary.explained,
			unexplained: report.summary.unexplained,
			byCategory: Object.fromEntries(
				FAMILY_DIFF_CATEGORIES.map((category) => [
					category,
					report.summary.byCategory[category]
				] as const)
			)
		},
		diffs: report.diffs.map((diff) => ({
			category: diff.category,
			status: diff.status,
			reason: diff.reason,
			oldDigest: { hash: diff.oldDigest.hash, byteLength: diff.oldDigest.byteLength },
			newDigest: { hash: diff.newDigest.hash, byteLength: diff.newDigest.byteLength }
		}))
	};
}

/**
 * Serialize one or more reports into a deterministic CI artifact string:
 * reports sorted by fixturePath (then family), canonical per-report key order
 * from {@link reportToPlain}, single trailing newline. The same reports (in
 * any input order) always serialize byte-identically. Writing the artifact is
 * the caller's explicit action; this helper never touches the filesystem and
 * never modifies expected output.
 */
export function serializeMigrationReports(
	reports: readonly FamilyMigrationReport[]
): string {
	const sorted = [...reports].sort((a, b) => {
		if (a.fixturePath !== b.fixturePath) {
			return a.fixturePath < b.fixturePath ? -1 : 1;
		}
		return a.family < b.family ? -1 : a.family > b.family ? 1 : 0;
	});
	return `${JSON.stringify(
		{ schemaVersion: FAMILY_MIGRATION_REPORT_SCHEMA_VERSION, reports: sorted.map(reportToPlain) },
		undefined,
		'\t'
	)}\n`;
}

/**
 * Fail-closed validation of a parsed artifact: unknown fields, wrong schema
 * version, non-closed-set categories, digest shape errors, or an inconsistent
 * `ok`/summary relation all reject the artifact.
 */
export function validateMigrationReportArtifact(
	value: unknown
): { ok: true } | { ok: false; issues: readonly MigrationDiffIssue[] } {
	const issues: MigrationDiffIssue[] = [];
	const push = (code: MigrationDiffIssueCode, message: string): void => {
		issues.push({ code, message, fixturePath: '' });
	};

	if (!isRecord(value)) {
		push('artifact-not-object', 'Artifact must be a plain object.');
		return { ok: false, issues };
	}
	for (const key of Object.keys(value)) {
		if (key !== 'schemaVersion' && key !== 'reports') {
			push('artifact-unknown-field', `Artifact field '${key}' is not part of the schema.`);
		}
	}
	if (value['schemaVersion'] !== FAMILY_MIGRATION_REPORT_SCHEMA_VERSION) {
		push(
			'artifact-invalid-schema-version',
			`Artifact schemaVersion must be ${FAMILY_MIGRATION_REPORT_SCHEMA_VERSION}.`
		);
	}
	const reports = value['reports'];
	if (!Array.isArray(reports)) {
		push('artifact-invalid-field', "Artifact field 'reports' must be an array.");
		return { ok: false, issues };
	}

	const seenPaths: string[] = [];
	for (const rawReport of reports) {
		if (!isRecord(rawReport)) {
			push('artifact-invalid-field', 'Every artifact report must be a plain object.');
			continue;
		}
		for (const key of Object.keys(rawReport)) {
			if (!(REPORT_FIELDS as readonly string[]).includes(key)) {
				push('artifact-unknown-field', `Report field '${key}' is not part of the schema.`);
			}
		}
		const fixturePath = rawReport['fixturePath'];
		if (typeof fixturePath !== 'string' || fixturePath.length === 0) {
			push('artifact-invalid-field', 'Report fixturePath must be a non-empty string.');
		} else if (seenPaths.includes(fixturePath)) {
			push('artifact-inconsistent', `Report for '${fixturePath}' appears more than once.`);
		} else {
			seenPaths.push(fixturePath);
		}
		const family = rawReport['family'];
		if (!isFamilyFixtureFamily(family)) {
			push('artifact-invalid-field', `Report family '${String(family)}' is not a known family.`);
		}
		if (typeof rawReport['schemaVersion'] !== 'number') {
			push('artifact-invalid-field', 'Report schemaVersion must be a number.');
		}
		if (typeof rawReport['manifestMatched'] !== 'boolean') {
			push('artifact-invalid-field', 'Report manifestMatched must be a boolean.');
		}

		const summary = rawReport['summary'];
		if (!isRecord(summary)) {
			push('artifact-invalid-field', 'Report summary must be a plain object.');
		} else {
			for (const key of Object.keys(summary)) {
				if (!(SUMMARY_FIELDS as readonly string[]).includes(key)) {
					push('artifact-unknown-field', `Summary field '${key}' is not part of the schema.`);
				}
			}
			for (const field of ['totalDiffs', 'explained', 'unexplained'] as const) {
				const count = summary[field];
				if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
					push('artifact-invalid-field', `Summary '${field}' must be a non-negative integer.`);
				}
			}
			const byCategory = summary['byCategory'];
			if (!isRecord(byCategory)) {
				push('artifact-invalid-field', 'Summary byCategory must be a plain object.');
			} else {
				for (const key of Object.keys(byCategory)) {
					if (!(FAMILY_DIFF_CATEGORIES as readonly string[]).includes(key)) {
						push(
							'artifact-inconsistent',
							`Summary byCategory key '${key}' is not a closed-set diff category.`
						);
					}
				}
			}
		}

		const diffs = rawReport['diffs'];
		if (!Array.isArray(diffs)) {
			push('artifact-invalid-field', 'Report diffs must be an array.');
		} else {
			for (const rawDiff of diffs) {
				if (!isRecord(rawDiff)) {
					push('artifact-invalid-field', 'Every diff entry must be a plain object.');
					continue;
				}
				for (const key of Object.keys(rawDiff)) {
					if (!(DIFF_FIELDS as readonly string[]).includes(key)) {
						push('artifact-unknown-field', `Diff entry field '${key}' is not part of the schema.`);
					}
				}
				const category = rawDiff['category'];
				if (
					typeof category !== 'string' ||
					!(FAMILY_DIFF_CATEGORIES as readonly string[]).includes(category)
				) {
					push(
						'artifact-inconsistent',
						`Diff category '${String(category)}' is not a closed-set category.`
					);
				}
				const status = rawDiff['status'];
				if (status !== 'explained' && status !== 'unexplained') {
					push('artifact-invalid-field', "Diff status must be 'explained' or 'unexplained'.");
				}
				const reason = rawDiff['reason'];
				if (status === 'explained' && typeof reason !== 'string') {
					push('artifact-invalid-field', 'Explained diffs must carry a reason string.');
				}
				if (status === 'unexplained' && reason !== null) {
					push('artifact-invalid-field', 'Unexplained diffs must carry reason null.');
				}
				for (const field of ['oldDigest', 'newDigest'] as const) {
					const digest = rawDiff[field];
					if (!isRecord(digest)) {
						push('artifact-invalid-field', `Diff ${field} must be a plain object.`);
						continue;
					}
					for (const key of Object.keys(digest)) {
						if (!(DIGEST_FIELDS as readonly string[]).includes(key)) {
							push('artifact-unknown-field', `Digest field '${key}' is not part of the schema.`);
						}
					}
					if (typeof digest['hash'] !== 'string' || !/^[0-9a-f]{16}$/.test(digest['hash'])) {
						push('artifact-invalid-field', `Diff ${field}.hash must be 16 lowercase hex chars.`);
					}
					const byteLength = digest['byteLength'];
					if (
						typeof byteLength !== 'number' ||
						!Number.isInteger(byteLength) ||
						byteLength < 0
					) {
						push('artifact-invalid-field', `Diff ${field}.byteLength must be a non-negative integer.`);
					}
				}
			}
		}

		const ok = rawReport['ok'];
		if (typeof ok !== 'boolean') {
			push('artifact-invalid-field', 'Report ok must be a boolean.');
		} else if (
			isRecord(summary) &&
			typeof summary['unexplained'] === 'number' &&
			ok !== (summary['unexplained'] === 0)
		) {
			push(
				'artifact-inconsistent',
				'Report ok must equal (unexplained === 0); refusing inconsistent artifact.'
			);
		}
	}

	return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
