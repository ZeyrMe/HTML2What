import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverMetadataBlockFamily } from '../../src/stages/recover/metadata-block';
import { parseDocument } from '../helpers';

const sourcePath = join(__dirname, '../../src/stages/recover/metadata-block.ts');

describe('RFC-6201 Story C - metadata-block local traversal contract', () => {
	test('fail-closed: metadata-block collection has no root-wide selector call', () => {
		const source = readFileSync(sourcePath, 'utf8');
		expect(source).toContain('function findFirstByTag');
		expect(source).toContain('function collectByTags');
		expect(source).toContain('root.children');
		expect(source).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*getElementsBy(TagName|ClassName)\s*\(/);
	});

	test('scopes the first h1 and metadata sibling to a detached root', () => {
		const document = parseDocument(
			'<div id="outside"><h1>Outside</h1><p>March 24, 2026</p></div>' +
			'<main><section><h1>Inside</h1><div class="meta"><time>2026-04-07</time></div></section>' +
			'<p>Body</p></main>',
		);
		const root = document.querySelector('main')!;

		recoverMetadataBlockFamily(root, { published: '2026-04-07', author: '' });

		expect(document.querySelector('#outside p')).not.toBeNull();
		expect(root.querySelector('.meta')).toBeNull();
		expect(root.querySelector('p')).not.toBeNull();
	});

	test('collects nested date elements in document order and removes only one sibling block', () => {
		const document = parseDocument(
			'<main><h1>Title</h1><div class="byline"><span><time>24 March 2026</time></span></div>' +
			'<p>Second block 2026-04-07</p><p>Body</p></main>',
		);
		const root = document.querySelector('main')!;

		recoverMetadataBlockFamily(root, { published: '', author: 'Ada' });

		expect(root.querySelector('.byline')).toBeNull();
		expect(root.querySelector('p')?.textContent).toContain('Second block');
	});

	test('removes descendant wbr elements from the supplied root only', () => {
		const document = parseDocument(
			'<div id="outside"><wbr></div><main><p>a<wbr>b</p><section><wbr></section></main>',
		);
		const root = document.querySelector('main')!;

		recoverMetadataBlockFamily(root, { published: '', author: '' });

		expect(root.querySelectorAll('wbr')).toHaveLength(0);
		expect(document.querySelector('#outside wbr')).not.toBeNull();
	});

	test('is idempotent when the metadata sibling and wbr nodes are already removed', () => {
		const document = parseDocument(
			'<main><h1>Title</h1><p>March 24, 2026</p><p>Body<wbr></p></main>',
		);
		const root = document.querySelector('main')!;

		const first = recoverMetadataBlockFamily(root, { published: '2026-03-24', author: '' });
		const second = recoverMetadataBlockFamily(root, { published: '2026-03-24', author: '' });

		expect(first.applied).toBe(true);
		expect(second.applied).toBe(true);
		expect(root.textContent).toBe('TitleBody');
		expect(root.querySelectorAll('wbr')).toHaveLength(0);
	});
});
