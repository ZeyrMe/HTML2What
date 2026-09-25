import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runRecoverPipeline } from '../../src/stages/recover/pipeline';
import { parseDocument } from '../helpers';

const metadata = {
	title: 'Article',
	description: '',
	author: '',
	published: '',
	site: '',
	language: '',
	image: ''
} as const;

function run(rootHtml: string) {
	const document = parseDocument(rootHtml, 'https://example.com/article');
	const root = document.querySelector('main')!;
	return {
		document,
		result: runRecoverPipeline(root, {
			clone: document,
			metadata,
			profileStep: (_name, operation) => operation(),
			mediaResourceBridge: { inputs: [] },
			sourceUrl: 'https://example.com/article'
		})
	};
}

describe('RFC-6201 recover changes evidence', () => {
	test('does not report family changes for a no-op recover pass', () => {
		const first = run('<main><p>Body text.</p></main>');
		expect(first.result.changes).toEqual([]);

		const second = run(first.result.root.outerHTML);
		expect(second.result.changes).toEqual([]);
	});

	test('reports only the external-footnotes family when adoption changes the tree', () => {
		const document = parseDocument(`<!doctype html><html><body>
			<main><p>Body text.</p></main>
			<section class="footnote"><h2>References</h2><ol><li>Note</li></ol></section>
		</body></html>`, 'https://example.com/article');
		const root = document.querySelector('main')!;
		const result = runRecoverPipeline(root, {
			clone: document,
			metadata,
			profileStep: (_name, operation) => operation(),
			mediaResourceBridge: { inputs: [] },
			sourceUrl: 'https://example.com/article'
		});

		expect(result.changes).toContain('external-footnotes');
		expect(result.changes).not.toContain('callouts');
		expect(result.changes).not.toContain('math');
		expect(result.changes).not.toContain('code');
		expect(result.changes).not.toContain('media');
	});

	test('keeps the change vocabulary conditional and closed', () => {
		const source = readFileSync(join(__dirname, '../../src/stages/recover/pipeline.ts'), 'utf8');
		for (const change of [
			'external-footnotes',
			'footnotes-recover',
			'footnotes',
			'callouts',
			'math',
			'code',
			'media'
		]) {
			expect(source).toContain(`changes.push('${change}')`);
		}
		expect(source).not.toMatch(/\n\s*adoptExternalFootnotes\([^\n]+\);\n\s*changes\.push\('external-footnotes'\)/);
		expect(source).not.toMatch(/\n\s*recoverCalloutFamily\([^\n]+\);\n\s*changes\.push\('callouts'\)/);
		expect(source).not.toMatch(/\n\s*recoverMediaFamily\([\s\S]*?\);\n\s*input\.mediaResourceBridge\.inputs = stats\.resourceInputs;\n\s*changes\.push\('media'\)/);
	});
});
