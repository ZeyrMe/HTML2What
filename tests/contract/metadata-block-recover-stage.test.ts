import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverMetadataBlockFamily } from '../../src/stages/recover/metadata-block';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — metadata-block family ownership.
 *
 * The recover port's inline metadata-block branch (published/author gate,
 * h1-adjacent byline removal, <wbr> stripping) moved verbatim into the
 * recover-stage module `src/stages/recover/metadata-block.ts` together with
 * the legacy `removeMetadataBlock` algorithm body from
 * `src/removals/metadata-block.ts` (zero remaining consumers). The recover
 * pipeline owns the sequencing; the port only wires canonical stage
 * input/output: same profile step key, same `metadata-block` change flag,
 * same ordering.
 */

describe('RFC-6201 recover-stage metadata-block family ownership', () => {
	test('legacy removals module is deleted and production src no longer references it', () => {
		expect(existsSync(join(srcRoot, 'removals/metadata-block.ts'))).toBe(false);
		const ports = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const stage = readFileSync(
			join(srcRoot, 'stages/recover/canonical-stage.ts'),
			'utf8'
		);
		const pipeline = readFileSync(join(srcRoot, 'stages/recover/pipeline.ts'), 'utf8');
		expect(ports).not.toContain('removals/metadata-block');
		expect(stage).toContain("from './pipeline'");
		expect(stage).toContain('runRecoverPipeline');
		expect(ports).not.toContain('runRecoverPipeline');
		expect(pipeline).toContain("from './metadata-block'");
		expect(pipeline).toContain("'removeMetadataBlock'");
	});

	test('gated pass removes an h1-adjacent date block and reports applied', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<main><h1>Title</h1><p>Published March 24, 2026 by Ada</p><p>Real body content here.</p></main>
		</body></html>`);
		const root = doc.querySelector('main')!;
		const stats = recoverMetadataBlockFamily(root, { published: '2026-03-24', author: '' });
		expect(stats.applied).toBe(true);
		expect(root.querySelectorAll('p').length).toBe(1);
		expect(root.querySelector('p')!.textContent).toContain('Real body content');
	});

	test('gate applied without a removable block still reports applied (change-flag semantics)', () => {
		const doc = parseDocument('<main><h1>Title</h1><p>Body only.</p></main>');
		const root = doc.querySelector('main')!;
		const stats = recoverMetadataBlockFamily(root, { published: '', author: 'Ada' });
		expect(stats.applied).toBe(true);
		expect(root.querySelectorAll('p').length).toBe(1);
	});

	test('ungated pass keeps date blocks but still strips <wbr> elements', () => {
		const doc = parseDocument(
			'<main><h1>Title</h1><p>March 24, 2026</p><p>Body <wbr>text.</p></main>'
		);
		const root = doc.querySelector('main')!;
		const stats = recoverMetadataBlockFamily(root, { published: '', author: '' });
		expect(stats.applied).toBe(false);
		expect(root.querySelectorAll('p').length).toBe(2);
		expect(root.querySelectorAll('wbr').length).toBe(0);
		expect(root.querySelector('p:last-child')!.textContent).toBe('Body text.');
	});

	test('date match also inspects nested p/time elements', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<main><h1>Title</h1>
				<div><span><time>24 March 2026</time></span></div>
				<p>Real body content here.</p>
			</main>
		</body></html>`);
		const root = doc.querySelector('main')!;
		const stats = recoverMetadataBlockFamily(root, { published: '', author: 'Ada' });
		expect(stats.applied).toBe(true);
		expect(root.querySelector('div')).toBeNull();
		expect(root.querySelector('p')!.textContent).toContain('Real body content');
	});

	test('long (>300 chars) or date-less siblings are never removed', () => {
		const long = 'x'.repeat(350) + ' March 24, 2026';
		const doc = parseDocument(
			`<main><h1>T</h1><p>${long}</p><p>2026, March was fine.</p><p>Body.</p></main>`
		);
		const root = doc.querySelector('main')!;
		const stats = recoverMetadataBlockFamily(root, { published: '2026-03-24', author: '' });
		expect(stats.applied).toBe(true);
		expect(root.querySelectorAll('p').length).toBe(3);
	});

	test('pass is idempotent', () => {
		const doc = parseDocument(
			'<main><h1>Title</h1><p>2026-04-07 by Ada</p><p>Body text.</p></main>'
		);
		const root = doc.querySelector('main')!;
		const first = recoverMetadataBlockFamily(root, { published: '2026-04-07', author: '' });
		const second = recoverMetadataBlockFamily(root, { published: '2026-04-07', author: '' });
		expect(first.applied).toBe(true);
		expect(second.applied).toBe(true);
		expect(root.querySelectorAll('p').length).toBe(1);
	});
});
