// RFC-5103 Story B: compatibility diff classifier with allowlist gate.
//
// Compares two Story-A style manifests (baseline vs current) and classifies
// every byte-level hash difference. DOM-free, dependency-free (only `node:`
// builtins). Default classification for any fixture/Markdown/Profile/
// diagnostics hash difference is "byte"; callers may explicitly supply
// semantic/defect/breaking classifications via --classifications, but AST or
// semantic equivalence is NEVER auto-detected or auto-upgraded to compatible —
// every difference must be registered in the allowlist or the tool fails
// closed.
//
// Fail-closed rules:
//   - exit 0: no differences, or every difference is registered, valid,
//     non-expired, non-breaking, and no allowlist/classification entry is
//     stale.
//   - exit 1: unregistered difference, breaking difference, or any
//     schema/validation error.
//   - exit 2: command-line usage error.
//
// Allowlist entries must carry fixture/path/category(byte|semantic|defect|
// breaking)/reason/rfc(RFC-<number>)/reviewer(non-empty)/expires(ISO date,
// not in the past). Unknown fields, missing fields, invalid values, expired
// dates, duplicate keys, and entries matching nonexistent or unchanged items
// are rejected. Breaking entries never pass silently: they always yield exit 1.
//
// Output is deterministic: items sorted by (fixture, path), fixed key order,
// relative POSIX paths only, no timestamps, no absolute paths, no file
// contents, no secret material.
//
// Usage:
//   node scripts/compatibility/diff-classifier.mjs \
//     --baseline <manifest> --current <manifest> \
//     [--allowlist <path>] [--classifications <json-file>] [--json] [--help]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCHEMA_VERSION = 1;
export const CLASSIFIER_TOOL = 'scripts/compatibility/diff-classifier.mjs';
const TOOL = CLASSIFIER_TOOL;
const STORY = 'RFC-5103/Story-B';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const DEFAULT_ALLOWLIST = 'docs/generated/release/compatibility-allowlist.json';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const CATEGORIES = new Set(['byte', 'semantic', 'defect', 'breaking']);
const RFC_PATTERN = /^RFC-\d+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const EXPECTED_MANIFEST_KEYS = [
	'schemaVersion', 'tool', 'story', 'fixtureDirectory', 'expectedDirectory',
	'intermediateDirectory', 'counts', 'entries'
];
const ALLOWLIST_KEYS = ['fixture', 'path', 'category', 'reason', 'rfc', 'reviewer', 'expires'];
const CLASSIFICATION_KEYS = ['fixture', 'path', 'category'];

/** @typedef {{ path: string, sha256: string }} Artifact */
/** @typedef {{ fixture: Artifact, expectedMarkdown: Artifact, profileArtifacts: Artifact[], diagnosticsArtifact: Artifact | null }} ManifestEntry */
/** @typedef {{ schemaVersion: number, tool: string, story: string, fixtureDirectory: string, expectedDirectory: string, intermediateDirectory: string, counts: { fixtures: number, expectedMarkdown: number, profileArtifacts: number }, entries: ManifestEntry[] }} Manifest */
/** @typedef {{ fixture: string, path: string, category: string, reason: string, rfc: string, reviewer: string, expires: string }} AllowlistEntry */
/** @typedef {{ fixture: string, path: string, kind: 'fixture' | 'markdown' | 'profile' | 'diagnostics', baselineSha256: string, currentSha256: string }} Diff */

/** @param {string} label @param {string[]} messages */
export class ValidationError extends Error {
	/** @param {string} label @param {string[]} messages */
	constructor(label, messages) {
		super(`${label}: ${messages.join('; ')}`);
	}
}

/** @param {string} label @param {string[]} messages */
function fail(label, messages) {
	throw new ValidationError(label, messages);
}

/**
 * Narrow unknown to a plain object without asserting inner field types.
 * @param {string} label @param {unknown} object @returns {Record<string, unknown>}
 */
function asRecord(label, object) {
	if (typeof object !== 'object' || object === null || Array.isArray(object)) {
		fail(label, ['must be an object']);
	}
	return object;
}

/** @param {string} label @param {unknown} object @param {string[]} keys @returns {Record<string, unknown>} */
function assertExactKeys(label, object, keys) {
	const record = asRecord(label, object);
	const actual = Object.keys(record).sort();
	const expected = [...keys].sort();
	if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
		fail(label, [`unknown or missing fields; expected {${expected.join(', ')}}, found {${actual.join(', ')}}`]);
	}
	return record;
}

/** @param {string} label @param {Record<string, unknown>} record @param {string} key @returns {string} */
function stringField(label, record, key) {
	const value = record[key];
	if (typeof value !== 'string' || value.length === 0) {
		fail(`${label}.${key}`, ['must be a non-empty string']);
	}
	return value;
}

/** @param {string} label @param {Record<string, unknown>} record @param {string} key @returns {number} */
function countField(label, record, key) {
	const value = record[key];
	if (!Number.isInteger(value) || /** @type {unknown} */ (value) < 0) {
		fail(`${label}.${key}`, ['must be a non-negative integer']);
	}
	return value;
}

/** @param {string} label @param {string} relativePath */
function assertSafeRelative(label, relativePath) {
	const messages = [];
	if (typeof relativePath !== 'string' || relativePath.length === 0) {
		fail(label, ['path must be a non-empty string']);
	}
	if (relativePath.startsWith('/') || path.isAbsolute(relativePath)) {
		messages.push(`absolute path is not allowed: ${relativePath}`);
	}
	const normalized = path.posix.normalize(relativePath);
	if (normalized !== relativePath) {
		messages.push(`path must be normalized POSIX relative: ${relativePath}`);
	}
	if (normalized.split('/').includes('..')) {
		messages.push(`path escapes the repository: ${relativePath}`);
	}
	if (normalized.includes('\\')) {
		messages.push(`backslash separators are not allowed: ${relativePath}`);
	}
	if (messages.length > 0) fail(label, messages);
}

/** @param {string} label @param {unknown} artifact @returns {Artifact} */
function validateArtifact(label, artifact) {
	const record = assertExactKeys(label, artifact, ['path', 'sha256']);
	const artifactPath = stringField(label, record, 'path');
	assertSafeRelative(`${label}.path`, artifactPath);
	const sha256 = stringField(label, record, 'sha256');
	if (!HASH_PATTERN.test(sha256)) {
		fail(label, ['sha256 must be a lowercase 64-char hex string']);
	}
	return { path: artifactPath, sha256 };
}

/** @param {string} label @param {unknown} artifact @returns {Artifact | null} */
function validateNullableArtifact(label, artifact) {
	if (artifact === null) return null;
	return validateArtifact(label, artifact);
}

/** @param {string} label @param {unknown} manifest @returns {Manifest} */
export function validateManifest(label, manifest) {
	const record = assertExactKeys(label, manifest, EXPECTED_MANIFEST_KEYS);
	if (record.schemaVersion !== SCHEMA_VERSION) {
		fail(`${label}.schemaVersion`, [`expected ${SCHEMA_VERSION}, found ${JSON.stringify(record.schemaVersion)}`]);
	}
	for (const key of ['tool', 'story', 'fixtureDirectory', 'expectedDirectory', 'intermediateDirectory']) {
		stringField(label, record, key);
	}
	const countsRecord = assertExactKeys(`${label}.counts`, record.counts, ['fixtures', 'expectedMarkdown', 'profileArtifacts']);
	const counts = {
		fixtures: countField(`${label}.counts`, countsRecord, 'fixtures'),
		expectedMarkdown: countField(`${label}.counts`, countsRecord, 'expectedMarkdown'),
		profileArtifacts: countField(`${label}.counts`, countsRecord, 'profileArtifacts')
	};
	if (!Array.isArray(record.entries)) {
		fail(`${label}.entries`, ['must be an array']);
	}
	if (counts.fixtures !== record.entries.length) {
		fail(`${label}.counts.fixtures`, [`does not match entries length (${record.entries.length})`]);
	}
	/** @type {ManifestEntry[]} */
	const entries = [];
	const seen = new Set();
	for (const [index, entry] of record.entries.entries()) {
		const entryLabel = `${label}.entries[${index}]`;
		const entryRecord = assertExactKeys(entryLabel, entry, ['fixture', 'expectedMarkdown', 'profileArtifacts', 'diagnosticsArtifact']);
		const fixture = validateArtifact(`${entryLabel}.fixture`, entryRecord.fixture);
		const expectedMarkdown = validateArtifact(`${entryLabel}.expectedMarkdown`, entryRecord.expectedMarkdown);
		if (!Array.isArray(entryRecord.profileArtifacts)) {
			fail(`${entryLabel}.profileArtifacts`, ['must be an array']);
		}
		/** @type {Artifact[]} */
		const profileArtifacts = [];
		for (const [artifactIndex, artifact] of entryRecord.profileArtifacts.entries()) {
			profileArtifacts.push(validateArtifact(`${entryLabel}.profileArtifacts[${artifactIndex}]`, artifact));
		}
		const diagnosticsArtifact = validateNullableArtifact(`${entryLabel}.diagnosticsArtifact`, entryRecord.diagnosticsArtifact);
		if (expectedMarkdown.path === fixture.path) {
			fail(entryLabel, ['expectedMarkdown path must differ from fixture path']);
		}
		if (seen.has(fixture.path)) {
			fail(entryLabel, [`duplicate fixture path ${fixture.path}`]);
		}
		seen.add(fixture.path);
		entries.push({ fixture, expectedMarkdown, profileArtifacts, diagnosticsArtifact });
	}
	const artifactTotal = entries.reduce(
		(sum, entry) => sum + entry.profileArtifacts.length + (entry.diagnosticsArtifact === null ? 0 : 1), 0);
	if (counts.profileArtifacts !== artifactTotal) {
		fail(`${label}.counts.profileArtifacts`, [`does not match summed artifacts (${artifactTotal})`]);
	}
	return {
		schemaVersion: SCHEMA_VERSION,
		tool: stringField(label, record, 'tool'),
		story: stringField(label, record, 'story'),
		fixtureDirectory: stringField(label, record, 'fixtureDirectory'),
		expectedDirectory: stringField(label, record, 'expectedDirectory'),
		intermediateDirectory: stringField(label, record, 'intermediateDirectory'),
		counts,
		entries
	};
}

/** @param {string} label @param {string} relativePath @returns {string} raw text */
function readRepoFile(label, relativePath) {
	assertSafeRelative(label, relativePath);
	const absolute = path.join(repoRoot, relativePath);
	let raw;
	try {
		raw = fs.readFileSync(absolute, 'utf8');
	} catch {
		fail(label, [`cannot read file: ${relativePath}`]);
	}
	return raw;
}

/** @param {string} label @param {string} relativePath @returns {unknown} */
export function readJson(label, relativePath) {
	const raw = readRepoFile(label, relativePath);
	try {
		return JSON.parse(raw);
	} catch {
		fail(label, ['not valid JSON']);
	}
}

/**
 * @param {string} label
 * @param {string} value
 * @param {string} today ISO YYYY-MM-DD
 */
function validateExpires(label, value, today) {
	if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
		fail(`${label}.expires`, ['must be an ISO date string YYYY-MM-DD']);
	}
	const parsed = Date.parse(`${value}T00:00:00Z`);
	// Strict calendar check: JS Date rolls over invalid days (e.g. Feb 30), so
	// re-serialize via UTC getters and require round-trip identity.
	const strictOk = !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
	if (!strictOk) {
		fail(`${label}.expires`, [`invalid calendar date: ${value}`]);
	}
	// Reject expired entries at load time (fail-closed, never silently honored).
	if (value < today) {
		fail(`${label}.expires`, [`entry expired on ${value}; remove or renew it (reviewer + RFC required)`]);
	}
}

/** @param {string} label @param {unknown} document @param {string} today @returns {Map<string, AllowlistEntry>} */
export function loadAllowlist(label, document, today) {
	const record = assertExactKeys(label, document, ['schemaVersion', 'policy', 'entries']);
	if (record.schemaVersion !== SCHEMA_VERSION) {
		fail(`${label}.schemaVersion`, [`expected ${SCHEMA_VERSION}, found ${JSON.stringify(record.schemaVersion)}`]);
	}
	stringField(label, record, 'policy');
	if (!Array.isArray(record.entries)) {
		fail(`${label}.entries`, ['must be an array']);
	}
	/** @type {Map<string, AllowlistEntry>} */
	const byKey = new Map();
	for (const [index, entry] of record.entries.entries()) {
		const entryLabel = `${label}.entries[${index}]`;
		const entryRecord = assertExactKeys(entryLabel, entry, ALLOWLIST_KEYS);
		const fixture = stringField(entryLabel, entryRecord, 'fixture');
		assertSafeRelative(`${entryLabel}.fixture`, fixture);
		const entryPath = stringField(entryLabel, entryRecord, 'path');
		assertSafeRelative(`${entryLabel}.path`, entryPath);
		const category = stringField(entryLabel, entryRecord, 'category');
		if (!CATEGORIES.has(category)) {
			fail(`${entryLabel}.category`, [`must be one of byte|semantic|defect|breaking, found ${JSON.stringify(category)}`]);
		}
		const reason = stringField(entryLabel, entryRecord, 'reason');
		if (reason.trim().length === 0) {
			fail(`${entryLabel}.reason`, ['must be a non-empty string']);
		}
		const rfc = stringField(entryLabel, entryRecord, 'rfc');
		if (!RFC_PATTERN.test(rfc)) {
			fail(`${entryLabel}.rfc`, ['must match RFC-<number>']);
		}
		const reviewer = stringField(entryLabel, entryRecord, 'reviewer');
		if (reviewer.trim().length === 0) {
			fail(`${entryLabel}.reviewer`, ['must be a non-empty string']);
		}
		const expires = stringField(entryLabel, entryRecord, 'expires');
		validateExpires(entryLabel, expires, today);
		const key = `${fixture}\u0000${entryPath}`;
		if (byKey.has(key)) {
			fail(entryLabel, [`duplicate allowlist key: fixture=${fixture} path=${entryPath}`]);
		}
		byKey.set(key, { fixture, path: entryPath, category, reason, rfc, reviewer, expires });
	}
	return byKey;
}

/** @param {string} label @param {unknown} document @returns {Map<string, string>} */
export function loadClassifications(label, document) {
	if (!Array.isArray(document)) {
		fail(label, ['must be an array of {fixture, path, category} objects']);
	}
	/** @type {Map<string, string>} */
	const byKey = new Map();
	for (const [index, entry] of document.entries()) {
		const entryLabel = `${label}[${index}]`;
		const entryRecord = assertExactKeys(entryLabel, entry, CLASSIFICATION_KEYS);
		const fixture = stringField(entryLabel, entryRecord, 'fixture');
		assertSafeRelative(`${entryLabel}.fixture`, fixture);
		const entryPath = stringField(entryLabel, entryRecord, 'path');
		assertSafeRelative(`${entryLabel}.path`, entryPath);
		const category = stringField(entryLabel, entryRecord, 'category');
		if (!CATEGORIES.has(category)) {
			fail(`${entryLabel}.category`, [`must be one of byte|semantic|defect|breaking, found ${JSON.stringify(category)}`]);
		}
		const key = `${fixture}\u0000${entryPath}`;
		if (byKey.has(key)) {
			fail(entryLabel, [`duplicate classification key: fixture=${fixture} path=${entryPath}`]);
		}
		byKey.set(key, category);
	}
	return byKey;
}

/**
 * Compare two validated manifests and produce the ordered difference list.
 * Fixture input hash changes are real differences too (kind "fixture"); they
 * default to category "byte" and must be registered like output changes or
 * fail closed.
 * @param {Manifest} baseline @param {Manifest} current @returns {Diff[]}
 */
export function computeDiffs(baseline, current) {
	const baselineByFixture = new Map(baseline.entries.map(entry => [entry.fixture.path, entry]));
	const currentByFixture = new Map(current.entries.map(entry => [entry.fixture.path, entry]));
	const baselineSet = new Set(baselineByFixture.keys());
	const currentSet = new Set(currentByFixture.keys());
	const fixtureErrors = [];
	for (const fixture of baselineSet) {
		if (!currentSet.has(fixture)) fixtureErrors.push(`fixture missing from current manifest: ${fixture}`);
	}
	for (const fixture of currentSet) {
		if (!baselineSet.has(fixture)) fixtureErrors.push(`fixture missing from baseline manifest: ${fixture}`);
	}
	if (fixtureErrors.length > 0) fail('fixture-set', fixtureErrors);

	/** @type {Diff[]} */
	const diffs = [];
	for (const fixturePath of [...baselineSet].sort()) {
		const base = /** @type {ManifestEntry} */ (baselineByFixture.get(fixturePath));
		const curr = /** @type {ManifestEntry} */ (currentByFixture.get(fixturePath));
		// Artifact count must match; otherwise current introduced/removed artifacts.
		if (base.profileArtifacts.length !== curr.profileArtifacts.length) {
			fail('artifact-set', [`${fixturePath}: profile artifact count changed (${base.profileArtifacts.length} -> ${curr.profileArtifacts.length})`]);
		}
		if ((base.diagnosticsArtifact === null) !== (curr.diagnosticsArtifact === null)) {
			fail('artifact-set', [`${fixturePath}: diagnostics artifact presence changed`]);
		}
		/** @type {Array<{ kind: Diff['kind'], base: Artifact | null, curr: Artifact | null }>} */
		const pairs = [
			{ kind: 'fixture', base: base.fixture, curr: curr.fixture },
			{ kind: 'markdown', base: base.expectedMarkdown, curr: curr.expectedMarkdown },
			...base.profileArtifacts.map((artifact, index) =>
				({ kind: 'profile', base: artifact, curr: curr.profileArtifacts[index] })),
			...(base.diagnosticsArtifact !== null || curr.diagnosticsArtifact !== null
				? [{ kind: 'diagnostics', base: base.diagnosticsArtifact, curr: curr.diagnosticsArtifact }]
				: [])
		];
		for (const { kind, base: baseArtifact, curr: currArtifact } of pairs) {
			if (baseArtifact === null || currArtifact === null) {
				fail('artifact-set', [`${fixturePath}: unexpected null ${kind} artifact`]);
			}
			if (baseArtifact.path !== currArtifact.path) {
				fail('artifact-set', [`${fixturePath}: artifact path changed (${baseArtifact.path} -> ${currArtifact.path})`]);
			}
			if (baseArtifact.sha256 !== currArtifact.sha256) {
				diffs.push({
					fixture: fixturePath,
					path: baseArtifact.path,
					kind,
					baselineSha256: baseArtifact.sha256,
					currentSha256: currArtifact.sha256
				});
			}
		}
	}
	diffs.sort((left, right) =>
		left.fixture < right.fixture ? -1 : left.fixture > right.fixture ? 1 :
		left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
	return diffs;
}

/**
 * Apply allowlist/classification semantics to a diff list. Shared by the
 * classifier CLI and the CI compatibility report so both tools enforce
 * identical fail-closed rules (breaking never passes, category mismatch is
 * unregistered, default category is "byte").
 * @param {Diff[]} diffs @param {Map<string, AllowlistEntry>} allowlistEntries @param {Map<string, string>} classifications
 * @returns {{ items: Array<{ fixture: string, path: string, kind: string, category: string, status: string }>, counts: { allowed: number, unregistered: number, breaking: number } }}
 */
export function classifyDiffs(diffs, allowlistEntries, classifications) {
	/** @type {Array<{ fixture: string, path: string, kind: string, category: string, status: string }>} */
	const items = [];
	let allowedCount = 0;
	let unregisteredCount = 0;
	let breakingCount = 0;
	for (const diff of diffs) {
		const key = `${diff.fixture}\u0000${diff.path}`;
		const declaredCategory = classifications.get(key) ?? 'byte';
		const allowEntry = allowlistEntries.get(key) ?? null;
		let status;
		if (declaredCategory === 'breaking') {
			status = 'breaking';
			breakingCount++;
		} else if (allowEntry === null) {
			status = 'unregistered';
			unregisteredCount++;
		} else if (allowEntry.category !== declaredCategory) {
			status = 'unregistered';
			unregisteredCount++;
		} else if (allowEntry.category === 'breaking') {
			// Valid breaking registration never passes silently.
			status = 'breaking';
			breakingCount++;
		} else {
			status = 'allowed';
			allowedCount++;
		}
		items.push({
			fixture: diff.fixture,
			path: diff.path,
			kind: diff.kind,
			category: declaredCategory,
			status
		});
	}
	return { items, counts: { allowed: allowedCount, unregistered: unregisteredCount, breaking: breakingCount } };
}

/**
 * Stale allowlist entries (no matching difference) are rejected, not ignored.
 * @param {Map<string, AllowlistEntry>} allowlistEntries
 * @param {Set<string>} usedKeys keys actually matched by a difference
 */
export function assertNoStaleAllowlistEntries(allowlistEntries, usedKeys) {
	const stale = [];
	for (const key of [...allowlistEntries.keys()].sort()) {
		if (!usedKeys.has(key)) {
			const [fixture, artifactPath] = key.split('\u0000');
			stale.push(`fixture=${fixture} path=${artifactPath}`);
		}
	}
	if (stale.length > 0) {
		fail('allowlist', [`entries match nonexistent or unchanged items (remove them): ${stale.join(', ')}`]);
	}
}

/**
 * @param {string[]} rawArgs
 * @returns {{ baseline: string, current: string, allowlist: string | null, classifications: string | null, json: boolean, help: boolean }}
 */
function parseArgs(rawArgs) {
	const parsed = { baseline: '', current: '', allowlist: null, classifications: null, json: false, help: false };
	for (let index = 0; index < rawArgs.length; index++) {
		const arg = rawArgs[index];
		const value = () => {
			const next = rawArgs[index + 1];
			if (typeof next !== 'string' || next.length === 0 || next.startsWith('--')) {
				console.error(`error: ${arg} requires a value argument`);
				process.exit(2);
			}
			index++;
			return next;
		};
		if (arg === '--baseline') parsed.baseline = value();
		else if (arg === '--current') parsed.current = value();
		else if (arg === '--allowlist') parsed.allowlist = value();
		else if (arg === '--classifications') parsed.classifications = value();
		else if (arg === '--json') parsed.json = true;
		else if (arg === '--help' || arg === '-h') parsed.help = true;
		else {
			console.error(`error: unknown argument ${arg}`);
			process.exit(2);
		}
	}
	if (!parsed.help) {
		for (const key of /** @type {('baseline' | 'current')[]} */ (['baseline', 'current'])) {
			if (!parsed[key]) {
				console.error(`error: --${key} is required`);
				process.exit(2);
			}
		}
	}
	return parsed;
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.help) {
		console.log(`Usage: node ${TOOL} --baseline <manifest> --current <manifest> [--allowlist <path>] [--classifications <json-file>] [--json]`);
		console.log(`Default allowlist (when --allowlist is omitted): ${DEFAULT_ALLOWLIST}`);
		console.log('Exit codes: 0 = clean/all differences registered and non-breaking; 1 = unregistered difference, breaking difference, or schema error; 2 = usage error.');
		return;
	}

	const today = new Date().toISOString().slice(0, 10);

	try {
		const baseline = validateManifest('baseline manifest', readJson('baseline manifest', args.baseline));
		const current = validateManifest('current manifest', readJson('current manifest', args.current));

		const allowlistPath = args.allowlist ?? DEFAULT_ALLOWLIST;
		/** @type {Map<string, AllowlistEntry>} */
		let allowlistEntries = new Map();
		if (fs.existsSync(path.join(repoRoot, allowlistPath))) {
			allowlistEntries = loadAllowlist('allowlist', readJson('allowlist', allowlistPath), today);
		} else if (args.allowlist !== null) {
			fail('allowlist', [`cannot read file: ${args.allowlist}`]);
		}

		/** @type {Map<string, string>} */
		let classifications = new Map();
		if (args.classifications !== null) {
			classifications = loadClassifications('classifications', readJson('classifications', args.classifications));
		}

		const diffs = computeDiffs(baseline, current);

		// Explicit classifications must be anchored to actual hash differences — a
		// classification for a nonexistent or unchanged item is an error.
		const diffKeys = new Set(diffs.map(diff => `${diff.fixture}\u0000${diff.path}`));
		for (const key of classifications.keys()) {
			if (!diffKeys.has(key)) {
				const [fixture, artifactPath] = key.split('\u0000');
				fail('classifications', [`classification for unchanged or nonexistent item: fixture=${fixture} path=${artifactPath}`]);
			}
		}

		const { items, counts } = classifyDiffs(diffs, allowlistEntries, classifications);
		const allowedCount = counts.allowed;
		const unregisteredCount = counts.unregistered;
		const breakingCount = counts.breaking;
		const usedAllowlistKeys = new Set(
			diffs.map(diff => `${diff.fixture}\u0000${diff.path}`).filter(key => allowlistEntries.has(key)));
		assertNoStaleAllowlistEntries(allowlistEntries, usedAllowlistKeys);

		const exitCode = unregisteredCount > 0 || breakingCount > 0 ? 1 : 0;
		const report = {
			schemaVersion: SCHEMA_VERSION,
			tool: TOOL,
			story: STORY,
			baseline: args.baseline,
			current: args.current,
			allowlist: allowlistPath,
			summary: {
				diffs: items.length,
				allowed: allowedCount,
				unregistered: unregisteredCount,
				breaking: breakingCount,
				exitCode
			},
			items
		};

		if (args.json) {
			process.stdout.write(`${JSON.stringify(report, null, '\t')}\n`);
		} else {
			console.log(`baseline: ${report.baseline}`);
			console.log(`current:  ${report.current}`);
			console.log(`allowlist: ${report.allowlist}`);
			for (const item of items) {
				console.log(`${item.status}\t${item.category}\t${item.kind}\t${item.fixture}\t${item.path}`);
			}
			console.log(`summary: ${report.summary.diffs} diff(s), ${report.summary.allowed} allowed, ${report.summary.unregistered} unregistered, ${report.summary.breaking} breaking`);
			if (exitCode === 1) {
				console.error('error: unregistered or breaking differences present — register them in the allowlist (fixture/path/category/reason/rfc/reviewer/expires) or fix the regression');
			}
		}
		process.exit(exitCode);
	} catch (error) {
		if (error instanceof ValidationError) {
			console.error(`error: ${error.message}`);
			process.exit(1);
		}
		console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}

// CLI entry only when executed directly; importing (Story C report tool) must
// not run the CLI. Compare realpaths because ESM module resolution follows
// symlinks while process.argv[1] does not (macOS /var vs /private/var).
const invokedScript = process.argv[1] ? pathToFileURL(fs.realpathSync(process.argv[1])).href : '';
if (import.meta.url === invokedScript) {
	main();
}
