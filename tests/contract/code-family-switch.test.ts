import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Defuddle } from '../helpers/legacy-facade';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';
import { recoverCodeFamily } from '../../src/stages/recover/code';
import { parseDocument } from '../helpers';

const ROOT = __dirname.replace(/\/tests\/contract$/, '');

function fixture(name: string): string {
	return readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8');
}

function recover(name: string): { document: Document; processed: number } {
	const document = parseDocument(fixture(name));
	const result = recoverCodeFamily(document.body ?? document.documentElement, document);
	return { document, processed: result.processedCount };
}

describe('RFC-4403 Story C code family switch', () => {
	test('recovers highlighter fixtures into canonical blocks and is idempotent', () => {
		const { document, processed } = recover('code-blocks--hexo-br.html');
		expect(processed).toBeGreaterThan(0);
		const blocks = document.querySelectorAll('pre[data-defuddle-code="recovered"]');
		expect(blocks.length).toBe(3);
		expect(blocks[0]?.querySelector('code')?.getAttribute('data-lang')).toBe('bash');
		expect(blocks[0]?.textContent).toContain('echo hello');
		expect(document.querySelectorAll('.gutter, .line').length).toBe(0);

		const before = document.body?.innerHTML ?? '';
		expect(recoverCodeFamily(document.body ?? document.documentElement, document).processedCount).toBe(0);
		expect(document.body?.innerHTML ?? '').toBe(before);
	});

	test('maps CodeMirror header evidence without leaking toolbar labels', () => {
		const { document, processed } = recover('codeblocks--chatgpt-codemirror.html');
		expect(processed).toBeGreaterThan(0);
		const code = document.querySelector('pre[data-defuddle-code="recovered"] code');
		expect(code?.getAttribute('data-lang')).toBe('python');
		expect(code?.textContent).toContain('def fibonacci_generator');
		expect(code?.textContent).not.toContain('Python');
		expect(document.querySelectorAll('button, svg').length).toBe(0);
	});

	test('merges only explicit Verso fragments and preserves an empty interior fragment', () => {
		const grouped = recover('issues--159-lean-verso-grouped-blocks.html').document;
		const groupedBlocks = grouped.querySelectorAll('pre[data-defuddle-code="recovered"]');
		expect(groupedBlocks.length).toBe(1);
		expect(groupedBlocks[0]?.textContent).toContain('#check Nat');
		expect(groupedBlocks[0]?.textContent).toContain('Nat : Type');

		const empty = recover('issues--159-lean-verso-empty-line-preserved.html').document;
		const text = empty.querySelector('pre[data-defuddle-code="recovered"]')?.textContent ?? '';
		expect(text).toContain('Bool.true : Bool\n\n/- Evaluate -/');
	});

	test('removes the deleted legacy code rule module and keeps the public runtime surface closed', () => {
		const standardize = readFileSync(`${ROOT}/src/standardize.ts`, 'utf8');
		expect(standardize).not.toContain('...codeBlockRules');
		expect(standardize).not.toContain('mergeAdjacentVersoCodeBlocks(element');
		expect(existsSync(`${ROOT}/src/elements/code.ts`)).toBe(false);
	});

	test('preserves exporter fence behavior after the family switch', () => {
		const document = parseDocument(fixture('codeblocks--rouge-linenums.html'));
		const result = new Defuddle(document, {
			contentSelector: 'article, main, body',
			removeHiddenElements: false,
			removeLowScoring: false,
			removeContentPatterns: false,
			removeSmallImages: false,
			markdown: false,
			url: 'https://example.test/code',
		}).parse();
		const built = buildValidatedContentProfile(document, result.content);
		expect(built.status).toBe('success');
		if (built.status !== 'success') return;
		const outcome = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, built.profile, 'commonmark');
		expect(outcome.status).not.toBe('failure');
		const markdown = outcome.status === 'failure' ? '' : outcome.output;
		expect(markdown).toContain('```cpp');
		expect(markdown).toContain('using Int = int;');
	});
});
