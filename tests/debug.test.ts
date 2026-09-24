import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read } from '../src/node';

/**
 * RFC-6201 canonical diagnostics contract.
 *
 * The old debug object and pipeline-toggle options were legacy response
 * surfaces. Diagnostics are now opt-in on `read`; extraction policy remains a
 * closed internal contract rather than caller-controlled compatibility flags.
 */

const fixturePath = join(__dirname, 'fixtures', 'general--stephango.com-buy-wisely.html');
const fixtureHtml = readFileSync(fixturePath, 'utf-8');
const fixtureUrl = 'https://stephango.com/buy-wisely';

describe('Canonical diagnostics', () => {
	test('diagnostics are opt-in and structured', async () => {
		const html = `<!doctype html><html><body>
			<main><h1>Article title</h1><p>${'Useful article prose, '.repeat(30)}</p></main>
			<div class="sidebar">Repeated clutter target</div>
		</body></html>`;
		const withoutDiagnostics = await read(html, { url: fixtureUrl });
		const withDiagnostics = await read(html, { url: fixtureUrl, diagnostics: true });

		expect(withoutDiagnostics.status).toBe('success');
		expect(withDiagnostics.status).toBe('success');
		if (withoutDiagnostics.status !== 'success' || withDiagnostics.status !== 'success') return;
		expect(withoutDiagnostics.diagnostics).toEqual([]);
		expect(withDiagnostics.diagnostics.length).toBeGreaterThan(0);
		expect(withDiagnostics.diagnostics).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: 'PIPELINE_REMOVAL_RECORDED' }),
			]),
		);
		expect(Object.isFrozen(withDiagnostics.diagnostics)).toBe(true);
	});

	test('diagnostics redact URL credentials and remain bounded', async () => {
		const secret = 'https://alice:super-secret@example.com/private';
		const html = `<!doctype html><html><body>
			<main><h1>Article title</h1><p>${'Useful article prose, '.repeat(30)}</p></main>
			<div class="sidebar"><a href="${secret}">${'Sensitive clutter '.repeat(40)}</a></div>
		</body></html>`;
		const result = await read(html, { url: secret, diagnostics: true });

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const serialized = JSON.stringify(result.diagnostics);
		expect(serialized).not.toContain('alice:super-secret@');
		for (const diagnostic of result.diagnostics) {
			expect(diagnostic.message.length).toBeLessThanOrEqual(240);
			expect(diagnostic.path.length).toBeLessThanOrEqual(240);
		}
	});

	test('legacy debug and pipeline toggle options are rejected', async () => {
		const result = await read(fixtureHtml, {
			url: fixtureUrl,
			debug: true,
			removeLowScoring: false,
		} as never);

		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues.some(issue => issue.code === 'options-unexpected-property')).toBe(true);
	});
});
