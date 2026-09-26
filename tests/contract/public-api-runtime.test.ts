import { describe, expect, test } from 'vitest';
import {
	exportDocument,
	read,
	type ExportDocumentResult,
	type ReadResult
} from '../../src/public';
import { read as readBrowser } from '../../src/public/browser';
import { parseDocument } from '../helpers';

const html = '<!doctype html><html><head><title>Public API</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const url = 'https://example.com/public-api';

describe('RFC-5301 public API runtime contract', () => {
	test('reads HTML into a frozen validated Profile and exports it', async () => {
		const result: ReadResult = await read(html, { url });

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.schemaVersion).toEqual({ major: 1, minor: 0 });
		expect(result.diagnostics).toEqual([]);
		expect(Object.isFrozen(result.profile)).toBe(true);
		expect(Object.isFrozen(result.profile.content)).toBe(true);

		const output: ExportDocumentResult = exportDocument(result.profile, {
			format: 'commonmark'
		});
		expect(output.status).toBe('success');
		if (output.status !== 'success') return;
		expect(output.mediaType).toBe('text/markdown');
		expect(output.diagnostics).toEqual([]);
		expect(output.output).toBe('## Title\n\nBody **text**.');
	});

	test('keeps lossy export explicit and queryable', async () => {
		const result = await read('<article><table><tr><td>A</td><td>B</td></tr></table></article>', { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;

		const output = exportDocument(result.profile, {
			format: 'commonmark',
			options: { common: { failurePolicy: 'lossy' } }
		});
		expect(['success', 'lossy']).toContain(output.status);
		if (output.status === 'lossy') {
			expect(output.degradations.length).toBeGreaterThan(0);
			expect(output.output.length).toBeGreaterThan(0);
		}
	});

	test('accepts a standard DOM Document through the browser adapter shape', async () => {
		const result = await read(parseDocument(html, url));
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.metadata.claims.some((claim) => claim.key === 'title')).toBe(true);
	});

	test('runs the browser adapter with an injected parser and no Node adapter', async () => {
		const result = await readBrowser(html, {
			url,
			parseHtml: (source, pageUrl) => parseDocument(source, pageUrl)
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.metadata.claims.some((claim) => claim.key === 'title')).toBe(true);
	});

	test('projects opt-in pipeline diagnostics while keeping the default empty', async () => {
		const diagnosticHtml = `<!doctype html><html><body>
			<main><h1>Article title</h1><p>${'Useful article prose, '.repeat(30)}</p></main>
			<div class="sidebar">Repeated clutter target</div>
		</body></html>`;
		const withoutDiagnostics = await read(diagnosticHtml, { url });
		const withDiagnostics = await read(diagnosticHtml, { url, diagnostics: true });

		expect(withoutDiagnostics.status).toBe('success');
		if (withoutDiagnostics.status !== 'success') return;
		expect(withoutDiagnostics.diagnostics).toEqual([]);
		expect(withDiagnostics.status).toBe('success');
		if (withDiagnostics.status !== 'success') return;
		expect(withDiagnostics.diagnostics.length).toBeGreaterThan(0);
		expect(withDiagnostics.diagnostics.some((diagnostic) => diagnostic.code === 'PIPELINE_REMOVAL_RECORDED')).toBe(true);
		expect(Object.isFrozen(withDiagnostics.diagnostics)).toBe(true);
	});

	test('returns structured validation failures without calling an exporter', () => {
		const invalid = exportDocument({ profile: { content: 'not-a-profile' } }, { format: 'commonmark' });

		expect(invalid.status).toBe('failure');
		if (invalid.status !== 'failure') return;
		expect(invalid.error.code).toBe('PROFILE_INVALID');
		expect(invalid.issues.some((issue) => issue.path.startsWith('/profile'))).toBe(true);
		expect('output' in invalid).toBe(false);
	});

	test('rejects unknown format and malformed read input as structured failures', async () => {
		const malformed = await read(42 as never);
		expect(malformed.status).toBe('failure');
		if (malformed.status !== 'failure') return;
		expect(malformed.error.code).toBe('READ_INPUT_INVALID');

		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const unknown = exportDocument(result.profile, { format: 'rtf' as never });
		expect(unknown.status).toBe('failure');
		if (unknown.status !== 'failure') return;
		expect(unknown.error.code).toBe('UNSUPPORTED_FORMAT');
	});

	test('converts parser exceptions and present undefined options into safe failures', async () => {
		const parserFailure = await read('<article>Body</article>', {
			parseHtml: () => { throw new Error('secret parser detail'); }
		});
		expect(parserFailure.status).toBe('failure');
		if (parserFailure.status !== 'failure') return;
		expect(parserFailure.error.code).toBe('READ_FAILED');
		expect(parserFailure.error.message).not.toContain('secret');

		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const invalidOptions = exportDocument(result.profile, {
			format: 'commonmark',
			options: undefined
		} as never);
		expect(invalidOptions.status).toBe('failure');
		if (invalidOptions.status !== 'failure') return;
		expect(invalidOptions.error.code).toBe('OPTIONS_INVALID');
	});

	test('rejects the retired public useAsync option as an unknown property', async () => {
		const result = await read(html, { url, useAsync: false } as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues.some((issue) => issue.code === 'options-unexpected-property')).toBe(true);
	});

	test('does not swallow engine contract errors after parsing', async () => {
		const brokenDocument = {
			nodeType: 9,
			querySelector() {
				throw new Error('engine invariant');
			},
		};
		await expect(read(brokenDocument as never)).rejects.toThrow('working-document-clone invalid-source');
	});
});
