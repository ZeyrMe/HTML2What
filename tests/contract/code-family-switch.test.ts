import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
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

	// RFC-6201 batch: the legacy `code > pre` nesting fix migrated verbatim
	// from normalize/elements.ts into this recover-stage family pass.
	test('unwraps outer code around a pre and rebuilds one canonical block', () => {
		const document = parseDocument(
			'<div id="root"><p>intro</p><code><pre>let x = 1;</pre></code></div>',
			);
		const root = document.getElementById('root')!;
		const stats = recoverCodeFamily(root, document);
		expect(stats.processedCount).toBeGreaterThan(0);
		expect(root.querySelector('code > pre')).toBeNull();
		const block = root.querySelector('pre[data-defuddle-code="recovered"]');
		expect(block).not.toBeNull();
		expect(block!.textContent).toContain('let x = 1;');
		// Idempotent: no code > pre remains and repeated runs are no-ops.
		const before = root.innerHTML;
		expect(recoverCodeFamily(root, document).processedCount).toBe(0);
		expect(root.innerHTML).toBe(before);
	});

	test('keeps exporter output a fenced block, not an inline backtick span (code > pre)', async () => {
		const readResult = await read(
			parseDocument(
				'<article><p>Intro.</p><code><pre>let x = 1;</pre></code></article>',
				'https://example.test/nested',
			),
			{ url: 'https://example.test/nested' },
		);
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		const outcome = exportDocument(readResult.profile, { format: 'commonmark' });
		expect(outcome.status).toBe('success');
		if (outcome.status !== 'success') return;
		expect(outcome.output).toContain('```');
		expect(outcome.output).toContain('let x = 1;');
		expect(outcome.output).not.toMatch(/`let x = 1;`/);
	});

	test('removes the deleted legacy code rule module and keeps the public runtime surface closed', () => {
		const standardize = readFileSync(`${ROOT}/src/stages/normalize/pipeline.ts`, 'utf8');
		expect(standardize).not.toContain('...codeBlockRules');
		expect(standardize).not.toContain('mergeAdjacentVersoCodeBlocks(element');
		// RFC-6201 batch: the `code > pre` fix is owned exclusively by the
		// recover-stage family pass.
		const elements = readFileSync(`${ROOT}/src/stages/normalize/elements.ts`, 'utf8');
		expect(elements).not.toContain("'code > pre'");
		expect(existsSync(`${ROOT}/src/elements/code.ts`)).toBe(false);
	});

	// RFC-6201 Story D batch 4: the fence behavior is asserted through the
	// canonical contract (read -> exportDocument), not the legacy facade.
	test('preserves exporter fence behavior after the family switch', async () => {
		const readResult = await read(
			parseDocument(fixture('codeblocks--rouge-linenums.html'), 'https://example.test/code'),
			{ url: 'https://example.test/code' },
		);
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		const outcome = exportDocument(readResult.profile, { format: 'commonmark' });
		expect(outcome.status).toBe('success');
		if (outcome.status !== 'success') return;
		expect(outcome.output).toContain('```cpp');
		expect(outcome.output).toContain('using Int = int;');
	});
});
