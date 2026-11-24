import { describe, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';

const root = join(__dirname, '..');
const script = join(root, 'scripts', 'check-module-boundaries.mjs');

function runFixture(source: string, profileSource?: string): { status: number; output: string } {
	const fixtureRoot = mkdtempSync(join(tmpdir(), 'html2markdown-boundary-'));
	const exporterRoot = join(fixtureRoot, 'exporters');
	mkdirSync(exporterRoot, { recursive: true });
	writeFileSync(join(exporterRoot, 'fixture.ts'), source, 'utf8');
	if (profileSource !== undefined) {
		const profileRoot = join(fixtureRoot, 'profile', 'validation');
		mkdirSync(profileRoot, { recursive: true });
		writeFileSync(join(profileRoot, 'fixture.ts'), profileSource, 'utf8');
	}
	try {
		try {
			const output = execFileSync(process.execPath, [script, '--root', fixtureRoot], {
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe']
			});
			return { status: 0, output };
		} catch (error) {
			const childError = error as { status?: number; stdout?: string; stderr?: string };
			return {
				status: childError.status ?? -1,
				output: `${childError.stdout ?? ''}${childError.stderr ?? ''}`
			};
		}
	} finally {
		rmSync(fixtureRoot, { recursive: true, force: true });
	}
}

describe('RFC-2301 Story C exporter module boundaries', () => {
	test('passes the repository exporter imports', () => {
		const output = execFileSync(process.execPath, [script], { encoding: 'utf8' });
		expect(output).toContain('module-boundary gate passed');
	});

	test('rejects forbidden exporter imports in a real fixture', () => {
		const result = runFixture("import { removeHiddenElements } from '../removals/hidden';\n");

		expect(result.status).toBe(1);
		expect(result.output).toContain('forbidden exporter import');
	});

	test('accepts contract-only exporter imports in a real fixture', () => {
		const result = runFixture("import type { NormalizedHtml } from '../exporters/contracts';\nexport type Fixture = NormalizedHtml;\n");

		expect(result.status).toBe(0);
		expect(result.output).toContain('module-boundary gate passed');
	});

	test('rejects runtime imports from type-only profile allowlist', () => {
		const result = runFixture("import { PROFILE_SCHEMA_VERSION } from '../profile/document';\n");

		expect(result.status).toBe(1);
		expect(result.output).toContain('runtime reference to type-only-allowlisted module');
	});

	test.each([
		"import { createExporterOptions } from '../../exporters/contracts';",
		"import type { ExporterOptions } from '../../exporters/contracts';",
		"export type Options = import('../../api/export-validation').ExporterOptionsValidationResult;",
	])('rejects Profile dependencies on its consumers: %s', profileSource => {
		const result = runFixture('export {};', profileSource);
		expect(result.status).toBe(1);
		expect(result.output).toContain('forbidden Profile import');
	});

	test('rejects require and dynamic imports from type-only profile allowlist', () => {
		const requireResult = runFixture("const profile = require('../profile/document');\nvoid profile;\n");
		const dynamicResult = runFixture("async function load() { return import('../profile/document'); }\nvoid load;\n");

		expect(requireResult.status).toBe(1);
		expect(dynamicResult.status).toBe(1);
		expect(requireResult.output).toContain('runtime reference to type-only-allowlisted module');
		expect(dynamicResult.output).toContain('runtime reference to type-only-allowlisted module');
	});
});
