import { describe, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { tmpdir } from 'os';

const root = join(__dirname, '..');
const script = join(root, 'scripts', 'check-module-boundaries.mjs');

function runFixture(source: string): { status: number; output: string } {
	const fixtureRoot = mkdtempSync(join(tmpdir(), 'html2markdown-boundary-'));
	const exporterRoot = join(fixtureRoot, 'exporters');
	mkdirSync(exporterRoot, { recursive: true });
	writeFileSync(join(exporterRoot, 'fixture.ts'), source, 'utf8');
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
});
