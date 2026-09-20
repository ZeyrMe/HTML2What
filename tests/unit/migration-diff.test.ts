import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	buildFamilyMigrationReport,
	canonicalizePlainData,
	serializeMigrationReports,
	validateMigrationReportArtifact,
	type FamilyMigrationReport,
	type MigrationRunCapture,
} from '../../tests/harness/family-migration-diff';

const root = resolve(__dirname, '../..');
const checker = resolve(root, 'scripts/check-family-migration-diff.mjs');

function capture(overrides: Partial<MigrationRunCapture> = {}): MigrationRunCapture {
	return {
		domSummary: { elementCounts: { p: 2, img: 1 }, textLength: 120 },
		profile: { schemaVersion: { major: 1, minor: 0 }, nodes: [{ kind: 'mathBlock' }] },
		diagnostics: { entries: [] },
		markdown: '# Title\n\nParagraph one.\n\nParagraph two.\n',
		...overrides,
	};
}

function reportFor(
	overrides: {
		fixturePath?: string;
		family?: 'math' | 'code' | 'media' | 'footnote' | 'callout';
		old?: MigrationRunCapture;
		new?: MigrationRunCapture;
	} = {}
): FamilyMigrationReport {
	const result = buildFamilyMigrationReport({
		fixturePath: overrides.fixturePath ?? 'tests/fixtures/math--katex.html',
		family: overrides.family ?? 'math',
		old: overrides.old ?? capture(),
		new: overrides.new ?? capture(),
	});
	expect(result.ok).toBe(true);
	if (!result.ok) throw new Error('expected a valid migration report');
	return result.report;
}

describe('RFC-4401 Story B migration diff harness', () => {
	test('identical old/new captures produce no diffs and stay ok', () => {
		const report = reportFor();

		expect(report.ok).toBe(true);
		expect(report.manifestMatched).toBe(true);
		expect(report.summary).toEqual({
			totalDiffs: 0,
			explained: 0,
			unexplained: 0,
			byCategory: { structural: 0, semantic: 0, diagnostic: 0, serialization: 0 },
		});
		expect(report.diffs).toEqual([]);
	});

	test.each([
		[
			'structural',
			'tests/fixtures/callouts--obsidian-publish-callouts.html',
			'callout',
			{ domSummary: { elementCounts: { p: 3, img: 1 }, textLength: 140 } },
		],
		[
			'semantic',
			'tests/fixtures/math--katex.html',
			'math',
			{ profile: { schemaVersion: { major: 2, minor: 0 }, nodes: [{ kind: 'mathBlock' }] } },
		],
		[
			'diagnostic',
			'tests/fixtures/math--katex.html',
			'math',
			{ diagnostics: { entries: [{ code: 'changed' }] } },
		],
	] as const)('%s changes are classified as %s', (category, fixturePath, family, newOverrides) => {
		const report = reportFor({
			fixturePath,
			family,
			new: capture(newOverrides),
		});

		expect(report.ok).toBe(false);
		expect(report.diffs).toHaveLength(1);
		expect(report.diffs[0]).toMatchObject({ category, status: 'unexplained', reason: null });
		expect(report.summary.byCategory[category]).toBe(1);
	});

	test('math serialization difference is explained by the Story A manifest', () => {
		const report = reportFor({
			old: capture({ markdown: '# Title\n\n$$x$$\n' }),
			new: capture({ markdown: '# Title\n\n$$ x $$\n' }),
		});

		expect(report.ok).toBe(true);
		expect(report.diffs).toHaveLength(1);
		expect(report.diffs[0]).toMatchObject({
			category: 'serialization',
			status: 'explained',
			reason: expect.stringContaining('MathML attribute ordering'),
		});
	});

	test('any unexplained difference makes the report fail closed', () => {
		const result = buildFamilyMigrationReport({
			fixturePath: 'tests/fixtures/callouts--obsidian-publish-callouts.html',
			family: 'callout',
			old: capture(),
			new: capture({ domSummary: { elementCounts: { p: 4 }, textLength: 999 } }),
		});

		expect(result.ok).toBe(true);
	if (result.ok) {
			expect(result.report.ok).toBe(false);
			expect(result.report.summary.unexplained).toBe(1);
			expect(result.report.summary.explained).toBe(0);
		}
	});

	test('reports contain only bounded digests and reviewed metadata, never raw content or host paths', () => {
		const secret = '<html>VERY-SENSITIVE-PAGE-CONTENT</html>';
		const report = reportFor({
			old: capture({ markdown: secret }),
			new: capture({ markdown: `${secret}\nchanged` }),
		});
		const serialized = serializeMigrationReports([report]);

		expect(serialized).not.toContain(secret);
		expect(serialized).not.toContain('/Volumes/WorkDisk');
		expect(serialized).not.toMatch(/timestamp|createdAt|updatedAt/i);
		expect(serialized).toMatch(/"hash":\s*"[0-9a-f]{16}"/);
		expect(serialized).toMatch(/"byteLength":\s*\d+/);
	});

	test('canonical plain-data serialization is deterministic regardless of key insertion order', () => {
		const first = canonicalizePlainData({ z: 1, nested: { b: true, a: 'x' }, a: [3, 2, 1] });
		const second = canonicalizePlainData({ a: [3, 2, 1], nested: { a: 'x', b: true }, z: 1 });

		expect(first).toBe(second);
		expect(serializeMigrationReports([reportFor(), reportFor({ fixturePath: 'tests/fixtures/math--katex-data-math.html' })])).toBe(
			serializeMigrationReports([
				reportFor({ fixturePath: 'tests/fixtures/math--katex-data-math.html' }),
				reportFor(),
			])
		);
	});

	test('rejects unknown input fields and invalid run data', () => {
		const unknown = buildFamilyMigrationReport({
			fixturePath: 'tests/fixtures/math--katex.html',
			family: 'math',
			old: capture(),
			new: capture(),
			extraField: 'reject me',
		});
		const invalidInput: unknown = {
			fixturePath: 'tests/fixtures/math--katex.html',
			family: 'math',
			old: { ...capture(), markdown: 42 },
			new: capture(),
		};
		const invalid = buildFamilyMigrationReport(invalidInput);

		expect(unknown).toMatchObject({ ok: false, issues: [{ code: 'unknown-input-field' }] });
		expect(invalid).toMatchObject({ ok: false, issues: [{ code: 'capture-invalid-markdown' }] });
	});

	test('artifact validation rejects unknown fields, inconsistent status, and invalid categories', () => {
		const valid = JSON.parse(serializeMigrationReports([reportFor({
			fixturePath: 'tests/fixtures/callouts--obsidian-publish-callouts.html',
			family: 'callout',
			new: capture({ domSummary: { elementCounts: { p: 4 }, textLength: 999 } }),
		})]));
		expect(validateMigrationReportArtifact(valid)).toEqual({ ok: true });

		const unknownField = JSON.parse(JSON.stringify(valid));
		unknownField.reports[0].unexpected = true;
		expect(validateMigrationReportArtifact(unknownField)).toMatchObject({ ok: false, issues: [{ code: 'artifact-unknown-field' }] });

		const inconsistent = JSON.parse(JSON.stringify(valid));
		inconsistent.reports[0].ok = true;
		expect(validateMigrationReportArtifact(inconsistent)).toMatchObject({ ok: false, issues: [{ code: 'artifact-inconsistent' }] });

		const invalidCategory = JSON.parse(JSON.stringify(valid));
		invalidCategory.reports[0].diffs[0].category = 'other';
		expect(validateMigrationReportArtifact(invalidCategory)).toMatchObject({ ok: false, issues: [{ code: 'artifact-inconsistent' }] });
	});

	test('CLI self-test and artifact check execute successfully', () => {
		const selfTest = spawnSync(process.execPath, ['--no-warnings', checker, 'self-test'], {
			cwd: root,
			encoding: 'utf8',
		});
		expect(selfTest.status).toBe(0);
		expect(selfTest.stdout).toContain('family-migration-diff self-test passed');

		const directory = mkdtempSync(join(tmpdir(), 'family-migration-diff-'));
		try {
			const artifactPath = join(directory, 'artifact.json');
			writeFileSync(artifactPath, serializeMigrationReports([reportFor()]));
			const check = spawnSync(process.execPath, ['--no-warnings', checker, 'check', artifactPath], {
				cwd: root,
				encoding: 'utf8',
			});
			expect(check.status).toBe(0);
			expect(check.stdout).toContain('zero unexplained diffs');
			expect(readFileSync(artifactPath, 'utf8')).toContain('schemaVersion');
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
