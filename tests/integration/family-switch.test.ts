import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	buildFamilyMigrationReport,
	type FamilyMigrationReport,
	type MigrationRunCapture,
} from '../../tests/harness/family-migration-diff';
import {
	checkLegacyDeletion,
	resolveFamilySwitch,
	rollbackFamilyToLegacy,
} from '../../tests/harness/family-switch';
import {
	FAMILY_FIXTURE_MANIFEST,
	readFamilyFixtureManifest,
} from '../../tests/harness/family-fixture-manifest';

const root = resolve(__dirname, '../..');
const checker = resolve(root, 'scripts/check-family-switch.mjs');

function capture(overrides: Partial<MigrationRunCapture> = {}): MigrationRunCapture {
	return {
		domSummary: { elementCounts: { p: 2, sup: 1 }, textLength: 120 },
		profile: { schemaVersion: { major: 1, minor: 0 }, nodes: [] },
		diagnostics: { entries: [] },
		markdown: '# Title\n\nParagraph one.\n\nParagraph two.\n',
		...overrides,
	};
}

function reportsForFamily(family: 'math' | 'code' | 'media' | 'footnote' | 'callout'): FamilyMigrationReport[] {
	return FAMILY_FIXTURE_MANIFEST.filter(entry => entry.family === family).map(entry => {
		const result = buildFamilyMigrationReport({
			fixturePath: entry.fixturePath,
			family,
			old: capture(),
			new: capture(),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(`failed to build ${entry.fixturePath}`);
		return result.report;
	});
}

describe('RFC-4401 Story C family switch and legacy deletion gate', () => {
	test('legacy and shadow select legacy, while shadow is explicitly isolated', () => {
		const legacy = resolveFamilySwitch({ family: 'footnote', mode: 'legacy', reports: [] });
		const shadow = resolveFamilySwitch({ family: 'footnote', mode: 'shadow', reports: [] });

		expect(legacy).toMatchObject({
			ok: true,
			decision: { mode: 'legacy', selectedPath: 'legacy', shadowActive: false },
		});
		expect(shadow).toMatchObject({
			ok: true,
			decision: { mode: 'shadow', selectedPath: 'legacy', shadowActive: true },
		});
	});

		test('new selection requires every manifest fixture to have an ok report', () => {
			const reports = reportsForFamily('footnote');
			const firstReport = reports[0];
			if (!firstReport) throw new Error('footnote manifest must contain at least one fixture');
			const switched = resolveFamilySwitch({ family: 'footnote', mode: 'new', reports });
		expect(switched).toMatchObject({
			ok: true,
			decision: { mode: 'new', selectedPath: 'new', shadowActive: false },
		});

		const missing = resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: reports.slice(1) });
		expect(missing).toMatchObject({ ok: false, issues: [{ code: 'missing-family-report' }] });

			const broken = { ...firstReport, ok: false, summary: { ...firstReport.summary, unexplained: 1 } };
		const blocked = resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: [broken, ...reports.slice(1)] });
		expect(blocked).toMatchObject({ ok: false });
		if (!blocked.ok) {
			expect(blocked.issues.map(issue => issue.code)).toEqual(
				expect.arrayContaining(['report-not-ok', 'report-unexplained-diffs'])
			);
		}
	});

		test('rejects wrong families, unknown modes, unknown fields, and forged report relations', () => {
			const reports = reportsForFamily('footnote');
			const firstReport = reports[0];
			if (!firstReport) throw new Error('footnote manifest must contain at least one fixture');
		expect(resolveFamilySwitch({ family: 'callout', mode: 'new', reports }).ok).toBe(false);
		expect(resolveFamilySwitch({ family: 'footnote', mode: 'turbo', reports }).ok).toBe(false);
		expect(resolveFamilySwitch({ family: 'footnote', mode: 'new', reports, extra: true }).ok).toBe(false);

			const forged = {
				...firstReport,
				ok: true,
				summary: { ...firstReport.summary, unexplained: 0 },
			diffs: [{ category: 'structural', status: 'unexplained', reason: null }],
		};
		const forgedResult = resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: [forged, ...reports.slice(1)] });
		expect(forgedResult.ok).toBe(false);
	});

	test('rollback is immediate, scoped, and non-mutating', () => {
		const state = { modes: { footnote: 'new' as const, math: 'shadow' as const } };
		const result = rollbackFamilyToLegacy(state, 'footnote');

		expect(result).toMatchObject({ ok: true, state: { modes: { footnote: 'legacy', math: 'shadow' } } });
		expect(state.modes.footnote).toBe('new');
		expect(rollbackFamilyToLegacy({ modes: { footnote: 'new' }, extra: true }, 'footnote').ok).toBe(false);
		expect(rollbackFamilyToLegacy({ modes: { unknown: 'new' } }, 'footnote').ok).toBe(false);
	});

	test('legacy deletion requires a clean new switch and keeps migration flags out of public API', () => {
		const reports = reportsForFamily('footnote');
		const clean = checkLegacyDeletion({
			family: 'footnote',
			reports,
			flagExportNames: ['FAMILY_FLAG_FOOTNOTE'],
			publicApiExportNames: ['Defuddle', 'parse'],
		});
		expect(clean).toEqual({ ok: true, deletable: true, family: 'footnote' });

		const leaked = checkLegacyDeletion({
			family: 'footnote',
			reports,
			flagExportNames: ['familyMigrationFlags'],
			publicApiExportNames: ['Defuddle', 'familyMigrationFlags'],
		});
		expect(leaked).toMatchObject({ ok: false, issues: [{ code: 'flag-exposed-as-public-api' }] });

		const unknown = checkLegacyDeletion({
			family: 'footnote',
			reports,
			flagExportNames: [],
			publicApiExportNames: [],
			extra: true,
		});
		expect(unknown.ok).toBe(false);
	});

	test('migration flag vocabulary stays outside public runtime exports', () => {
		const publicEntryPoints = ['src/index.ts', 'src/index.full.ts', 'src/node.ts'];
		for (const entryPoint of publicEntryPoints) {
			const source = readFileSync(resolve(root, entryPoint), 'utf8');
			expect(source).not.toMatch(/family-switch|FAMILY_SWITCH_MODES|resolveFamilySwitch|familyMigrationFlags/);
		}
		expect(readFamilyFixtureManifest()).toHaveLength(19);
	});

	test('CLI self-test and approval artifact checker are independently executable', () => {
		const selfTest = spawnSync(process.execPath, ['--no-warnings', checker, 'self-test'], {
			cwd: root,
			encoding: 'utf8',
		});
		expect(selfTest.status).toBe(0);
		expect(selfTest.stdout).toContain('family-switch self-test passed');

		const directory = mkdtempSync(join(tmpdir(), 'family-switch-'));
		try {
			const artifactPath = join(directory, 'approval.json');
			writeFileSync(artifactPath, JSON.stringify({
				family: 'footnote',
				reports: reportsForFamily('footnote'),
				flagExportNames: ['FAMILY_FLAG_FOOTNOTE'],
			}));
			const check = spawnSync(process.execPath, ['--no-warnings', checker, 'check', artifactPath], {
				cwd: root,
				encoding: 'utf8',
			});
			expect(check.status).toBe(0);
			expect(check.stdout).toContain('passed the switch gate and the legacy deletion gate');

			writeFileSync(artifactPath, JSON.stringify({
				family: 'footnote',
				reports: reportsForFamily('footnote'),
				flagExportNames: [],
				unexpected: true,
			}));
			const rejected = spawnSync(process.execPath, ['--no-warnings', checker, 'check', artifactPath], {
				cwd: root,
				encoding: 'utf8',
			});
			expect(rejected.status).not.toBe(0);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
