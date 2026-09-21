// RFC-5103 Story A: read-only Markdown compatibility baseline manifest.
//
// Pure local reads of tests/fixtures/*.html and tests/expected/** — no network,
// no timestamps, no environment info, no absolute paths, no fixture content in
// output. Output is deterministic: entries are sorted by relative fixture path,
// keys are emitted in fixed order, hashes are UTF-8 SHA-256. Two runs on the
// same tree are byte-identical.
//
// Usage:
//   node scripts/compatibility/baseline-manifest.mjs            # print manifest JSON
//   node scripts/compatibility/baseline-manifest.mjs --generate # same, explicit
//   node scripts/compatibility/baseline-manifest.mjs --write <path>
//   node scripts/compatibility/baseline-manifest.mjs --check <manifest>
//
// --check never writes anything; exit code is fail-closed (0 = identical,
// 1 = any error, mismatch, or schema violation). --write refuses paths inside
// tests/expected (goldens are only updated by explicit fixture-update commands).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCHEMA_VERSION = 1;
const TOOL = 'scripts/compatibility/baseline-manifest.mjs';
const STORY = 'RFC-5103/Story-A';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const FIXTURE_DIR = 'tests/fixtures';
const EXPECTED_DIR = 'tests/expected';
const INTERMEDIATE_DIR = 'tests/expected/intermediate';

/** Root-level expected extensions beyond .md, paired per fixture. */

const HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * @param {string} label
 * @param {string} relativePath repo-relative POSIX path
 * @returns {{ path: string, sha256: string }}
 */
function fileEntry(label, relativePath) {
	const bytes = fs.readFileSync(path.join(repoRoot, relativePath));
	return { path: relativePath, sha256: hashBytes(label, bytes) };
}

/** @param {string} label @param {Uint8Array} bytes */
function hashBytes(label, bytes) {
	const digest = crypto.createHash('sha256').update(bytes).digest('hex');
	if (!HASH_PATTERN.test(digest)) {
		throw new Error(`${label}: produced invalid hash`);
	}
	return digest;
}

/** @param {string} label @param {string} relativePath */
function assertSafeRelative(label, relativePath) {
	if (typeof relativePath !== 'string' || relativePath.length === 0) {
		throw new Error(`${label}: path must be a non-empty string`);
	}
	if (relativePath.startsWith('/') || path.isAbsolute(relativePath)) {
		throw new Error(`${label}: absolute path is not allowed: ${relativePath}`);
	}
	const normalized = path.posix.normalize(relativePath);
	if (normalized !== relativePath) {
		throw new Error(`${label}: path must be normalized POSIX relative: ${relativePath}`);
	}
	if (normalized.split('/').includes('..')) {
		throw new Error(`${label}: path escapes the repository: ${relativePath}`);
	}
	if (normalized.includes('\\')) {
		throw new Error(`${label}: backslash separators are not allowed: ${relativePath}`);
	}
}

/** @param {string} dir @param {(name: string) => boolean} accept */
function listDir(dir, accept) {
	const absolute = path.join(repoRoot, dir);
	if (!fs.existsSync(absolute)) return [];
	return fs.readdirSync(absolute, { withFileTypes: true })
		.filter(entry => entry.isFile())
		.map(entry => entry.name)
		.filter(accept)
		.sort();
}

/**
 * @param {string} label
 * @param {unknown} value
 * @param {string} expected
 */
function assertKey(label, value, expected) {
	if (value !== expected) {
		throw new Error(`${label}: expected "${expected}", found ${JSON.stringify(value)}`);
	}
}

/** @param {string} label @param {unknown} object @param {string[]} keys */
function assertExactKeys(label, object, keys) {
	if (typeof object !== 'object' || object === null || Array.isArray(object)) {
		throw new Error(`${label}: must be an object`);
	}
	const actual = Object.keys(object).sort();
	const expected = [...keys].sort();
	if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
		throw new Error(`${label}: unknown or missing fields; expected {${expected.join(', ')}}, found {${actual.join(', ')}}`);
	}
}

/** @param {string} label @param {unknown} artifact */
function validateArtifact(label, artifact) {
	assertExactKeys(label, artifact, ['path', 'sha256']);
	// @ts-expect-error validated by assertExactKeys shape
	assertSafeRelative(label, artifact.path);
	// @ts-expect-error validated by assertExactKeys shape
	if (typeof artifact.sha256 !== 'string' || !HASH_PATTERN.test(artifact.sha256)) {
		throw new Error(`${label}: sha256 must be a lowercase 64-char hex string`);
	}
}

function buildManifest() {
	const fixtures = listDir(FIXTURE_DIR, name => name.endsWith('.html'));
	const expectedMarkdown = listDir(EXPECTED_DIR, name => name.endsWith('.md'));
	const expectedRootOptional = listDir(
		EXPECTED_DIR,
		name => name.endsWith('.html') || name.endsWith('.profile.json'),
	);
	const intermediate = listDir(
		INTERMEDIATE_DIR,
		name => name.endsWith('.html') || name.endsWith('.profile.json'),
	);

	// Reject unexpected file types in the expected root (fail-closed).
	for (const name of listDir(EXPECTED_DIR, () => true)) {
		if (name === 'intermediate') continue;
		if (!name.endsWith('.md') && !name.endsWith('.html') && !name.endsWith('.profile.json')) {
			throw new Error(`${EXPECTED_DIR}/${name}: unexpected file type in expected directory`);
		}
	}

	const fixtureNames = new Set(fixtures.map(name => name.slice(0, -'.html'.length)));
	const markdownNames = new Set(expectedMarkdown.map(name => name.slice(0, -'.md'.length)));

	for (const name of fixtureNames) {
		if (!markdownNames.has(name)) {
			throw new Error(`fixture without expected markdown: ${FIXTURE_DIR}/${name}.html (missing ${EXPECTED_DIR}/${name}.md)`);
		}
	}
	for (const name of markdownNames) {
		if (!fixtureNames.has(name)) {
			throw new Error(`expected markdown without fixture: ${EXPECTED_DIR}/${name}.md (missing ${FIXTURE_DIR}/${name}.html)`);
		}
	}

	const groupByStem = () => {
		/** @type {Map<string, string[]>} */
		const map = new Map();
		return {
			map,
			/** @param {string} name */
			add(name) {
				const stem = name.endsWith('.profile.json') ? name.slice(0, -'.profile.json'.length) : name.slice(0, -'.html'.length);
				const bucket = map.get(stem);
				if (bucket) bucket.push(name);
				else map.set(stem, [name]);
			}
		};
	};

	// Group optional root-level artifacts and intermediate artifacts by fixture
	// stem. A fixture may own multiple artifacts (.html and .profile.json), so
	// multi-map buckets are required — never overwrite.
	const rootOptionalByStem = groupByStem();
	for (const name of expectedRootOptional) rootOptionalByStem.add(name);
	const intermediateByStem = groupByStem();
	for (const name of intermediate) intermediateByStem.add(name);

	// Fail closed on orphan optional artifacts (no matching fixture).
	for (const [directory, grouping] of [[EXPECTED_DIR, rootOptionalByStem], [INTERMEDIATE_DIR, intermediateByStem]]) {
		for (const [stem, names] of grouping.map) {
			if (!fixtureNames.has(stem)) {
				throw new Error(`optional artifact without fixture: ${directory} (${names.join(', ')})`);
			}
		}
	}

	/** @type {Array<Record<string, unknown>>} */
	const entries = [];
	for (const fixtureFile of fixtures) {
		const stem = fixtureFile.slice(0, -'.html'.length);
		const profileArtifacts = [];
		for (const name of (rootOptionalByStem.map.get(stem) ?? []).slice().sort()) {
			profileArtifacts.push(fileEntry('profile artifact', `${EXPECTED_DIR}/${name}`));
		}
		for (const name of (intermediateByStem.map.get(stem) ?? []).slice().sort()) {
			profileArtifacts.push(fileEntry('profile artifact', `${INTERMEDIATE_DIR}/${name}`));
		}
		profileArtifacts.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
		entries.push({
			fixture: fileEntry('fixture', `${FIXTURE_DIR}/${fixtureFile}`),
			expectedMarkdown: fileEntry('expected markdown', `${EXPECTED_DIR}/${stem}.md`),
			profileArtifacts,
			// RFC-5103 has no persisted diagnostics artifact yet; explicit null.
			diagnosticsArtifact: null
		});
	}

	return {
		schemaVersion: SCHEMA_VERSION,
		tool: TOOL,
		story: STORY,
		fixtureDirectory: FIXTURE_DIR,
		expectedDirectory: EXPECTED_DIR,
		intermediateDirectory: INTERMEDIATE_DIR,
		counts: {
			fixtures: fixtures.length,
			expectedMarkdown: expectedMarkdown.length,
			profileArtifacts: entries.reduce((sum, entry) => sum + entry.profileArtifacts.length, 0)
		},
		entries
	};
}

function validateManifest(manifest) {
	assertExactKeys('manifest', manifest, [
		'schemaVersion', 'tool', 'story', 'fixtureDirectory', 'expectedDirectory',
		'intermediateDirectory', 'counts', 'entries'
	]);
	assertKey('manifest.schemaVersion', manifest.schemaVersion, SCHEMA_VERSION);
	assertKey('manifest.tool', manifest.tool, TOOL);
	assertKey('manifest.story', manifest.story, STORY);
	assertKey('manifest.fixtureDirectory', manifest.fixtureDirectory, FIXTURE_DIR);
	assertKey('manifest.expectedDirectory', manifest.expectedDirectory, EXPECTED_DIR);
	assertKey('manifest.intermediateDirectory', manifest.intermediateDirectory, INTERMEDIATE_DIR);
	assertExactKeys('manifest.counts', manifest.counts, ['fixtures', 'expectedMarkdown', 'profileArtifacts']);
	for (const key of ['fixtures', 'expectedMarkdown', 'profileArtifacts']) {
		if (!Number.isInteger(manifest.counts[key]) || manifest.counts[key] < 0) {
			throw new Error(`manifest.counts.${key}: must be a non-negative integer`);
		}
	}
	if (manifest.counts.fixtures !== manifest.entries.length) {
		throw new Error(`manifest.counts.fixtures (${manifest.counts.fixtures}) does not match entries length (${manifest.entries.length})`);
	}
	const artifactTotal = manifest.entries.reduce(
		(sum, entry) => sum + entry.profileArtifacts.length + (entry.diagnosticsArtifact === null ? 0 : 1), 0);
	if (manifest.counts.profileArtifacts !== artifactTotal) {
		throw new Error(`manifest.counts.profileArtifacts (${manifest.counts.profileArtifacts}) does not match summed artifacts (${artifactTotal})`);
	}
	// Entries must be sorted by fixture path (stable output invariant).
	for (let index = 1; index < manifest.entries.length; index++) {
		if (manifest.entries[index - 1].fixture.path >= manifest.entries[index].fixture.path) {
			throw new Error(`manifest.entries[${index}]: entries must be strictly sorted by fixture path`);
		}
	}
	if (!Array.isArray(manifest.entries)) {
		throw new Error('manifest.entries: must be an array');
	}
	const seen = new Set();
	for (const [index, entry] of manifest.entries.entries()) {
		const label = `manifest.entries[${index}]`;
		assertExactKeys(label, entry, ['fixture', 'expectedMarkdown', 'profileArtifacts', 'diagnosticsArtifact']);
		validateArtifact(`${label}.fixture`, entry.fixture);
		validateArtifact(`${label}.expectedMarkdown`, entry.expectedMarkdown);
		if (!Array.isArray(entry.profileArtifacts)) {
			throw new Error(`${label}.profileArtifacts: must be an array`);
		}
		for (const [artifactIndex, artifact] of entry.profileArtifacts.entries()) {
			validateArtifact(`${label}.profileArtifacts[${artifactIndex}]`, artifact);
		}
		if (entry.diagnosticsArtifact !== null) {
			validateArtifact(`${label}.diagnosticsArtifact`, entry.diagnosticsArtifact);
		}
		const fixturePath = entry.fixture.path;
		if (seen.has(fixturePath)) {
			throw new Error(`${label}: duplicate fixture path ${fixturePath}`);
		}
		seen.add(fixturePath);
	}
}

function serialize(manifest) {
	return `${JSON.stringify(manifest, null, '\t')}\n`;
}

/**
 * Reject symlink-aided writes: no path component from repoRoot to the target
 * may be a symlink, and the realpath of the deepest existing ancestor must
 * stay inside the repo and outside tests/expected.
 * @param {string} relativePath
 */
function assertWritableTarget(relativePath) {
	assertSafeRelative('--write path', relativePath);
	if (relativePath === EXPECTED_DIR || relativePath.startsWith(`${EXPECTED_DIR}/`)) {
		throw new Error(`--write path must not be inside ${EXPECTED_DIR}: ${relativePath}`);
	}
	const segments = relativePath.split('/');
	let current = repoRoot;
	for (const segment of segments) {
		if (segment.length === 0) continue;
		current = path.join(current, segment);
		let stats;
		try {
			stats = fs.lstatSync(current);
		} catch {
			// Does not exist yet; deepest existing ancestor checked so far.
			break;
		}
		if (stats.isSymbolicLink()) {
			throw new Error(`--write path traverses a symlink: ${relativePath} (at ${path.relative(repoRoot, path.dirname(current)) || '.'}/${segment})`);
		}
	}
	if (fs.existsSync(current)) {
		const resolved = fs.realpathSync(current);
		const resolvedRelative = path.relative(repoRoot, resolved);
		if (resolvedRelative.startsWith('..') || path.isAbsolute(resolvedRelative)) {
			throw new Error(`--write path resolves outside the repository: ${relativePath}`);
		}
		if (resolvedRelative === EXPECTED_DIR || resolvedRelative.startsWith(`${EXPECTED_DIR}/`)) {
			throw new Error(`--write path resolves inside ${EXPECTED_DIR}: ${relativePath}`);
		}
	}
}

function main() {
	const args = process.argv.slice(2);
	let mode = 'generate';
	let target = '';
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		if (arg === '--generate') {
			mode = 'generate';
		} else if (arg === '--write' || arg === '--check') {
			mode = arg === '--write' ? 'write' : 'check';
			target = args[index + 1];
			if (typeof target !== 'string' || target.length === 0 || target.startsWith('--')) {
				console.error(`error: ${arg} requires a path argument`);
				process.exit(1);
			}
			index++;
		} else if (arg === '--help' || arg === '-h') {
			console.log(`Usage: node ${TOOL} [--generate | --write <path> | --check <manifest>]`);
			return;
		} else {
			console.error(`error: unknown argument ${arg}`);
			process.exit(1);
		}
	}

	let manifest;
	try {
		manifest = buildManifest();
		validateManifest(manifest);
		const serialized = serialize(manifest);

		if (mode === 'generate') {
			process.stdout.write(serialized);
		} else if (mode === 'write') {
			assertWritableTarget(target);
			const absolute = path.join(repoRoot, target);
			fs.mkdirSync(path.dirname(absolute), { recursive: true });
			fs.writeFileSync(absolute, serialized, 'utf8');
			console.log(`wrote ${target} (${manifest.counts.fixtures} fixtures)`);
		} else {
			const manifestPath = path.isAbsolute(target) ? target : path.join(repoRoot, target);
			let raw;
			try {
				raw = fs.readFileSync(manifestPath, 'utf8');
			} catch {
				console.error(`error: cannot read manifest: ${target}`);
				process.exit(1);
			}
			/** @type {unknown} */
			let parsed;
			try {
				parsed = JSON.parse(raw);
			} catch {
				console.error(`error: ${target} is not valid JSON`);
				process.exit(1);
			}
			validateManifest(parsed);
			if (serialize(parsed) !== serialized) {
				console.error(`error: ${target} does not match the current tests tree`);
				console.error('  Regenerate explicitly with:');
				console.error(`    node ${TOOL} --write ${target}`);
				process.exit(1);
			}
			console.log(`ok: ${target} matches (${manifest.counts.fixtures} fixtures)`);
		}
	} catch (error) {
		console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}

main();
