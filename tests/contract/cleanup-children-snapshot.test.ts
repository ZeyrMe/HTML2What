import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { removeEmptyElements } from '../../src/stages/normalize/cleanup';

const sourcePath = join(__dirname, '../../src/stages/normalize/cleanup.ts');

describe('RFC-6201 Story C - cleanup children snapshot contract', () => {
	test('fail-closed: post-order cleanup snapshots children before removals', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('const removeEmptyDescendants');
		const end = source.indexOf('removeEmptyDescendants(element)', start);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const traversal = source.slice(start, end);
		expect(traversal).toContain('Array.from(owner.children)');
	});

	test('behavior: adjacent empty descendants are all removed', () => {
		const document = parseDocument(
			'<div id="root"><span></span><span></span><i></i><div> </div><p>keep</p></div>'
		);
		const root = document.getElementById('root')!;

		removeEmptyElements(root);

		expect(root.innerHTML).toBe('<p>keep</p>');
	});
});
