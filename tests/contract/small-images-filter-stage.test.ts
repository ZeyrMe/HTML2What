import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { findSmallImages, getElementIdentifier, removeSmallImages } from '../../src/stages/filter/small-images';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — small-image removal ownership.
 *
 * The legacy small-image removal algorithm moved verbatim from
 * `src/removals/small-images.ts` (zero remaining consumers) into the
 * filter-stage module `src/stages/filter/small-images.ts`. The filter port
 * keeps only canonical input wiring: same `removeSmallImages` profile step
 * key, same `input.options.removeSmallImages` gate, same ordering, and the
 * live-source measurement (`findSmallImages`) is wired through the
 * extraction session exactly as before.
 */

describe('RFC-6201 filter-stage small-image removal ownership', () => {
	test('legacy removals module is deleted and the port imports the stage module', () => {
		expect(existsSync(join(srcRoot, 'removals/small-images.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'removals/hidden.ts'))).toBe(false);

		const ports = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const stage = readFileSync(join(srcRoot, 'stages/filter/canonical-stage.ts'), 'utf8');
		const pipeline = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(ports).not.toContain('removals/small-images');
		expect(ports).not.toContain('runFilterPipeline');
		expect(stage).toContain("from './pipeline'");
		expect(pipeline).toContain("from './small-images'");
		expect(pipeline).toContain("'removeSmallImages'");
		expect(pipeline).toContain('input.options.removeSmallImages');

		const attempt = readFileSync(
			join(srcRoot, 'application/canonical-attempt-execution.ts'),
			'utf8'
		);
		expect(attempt).not.toContain('removals/small-images');
		expect(attempt).toContain("from '../stages/filter/small-images'");
	});

	test('stage module keeps its dependencies inward and carries no forwarding shell', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/small-images.ts'), 'utf8');
		expect(source).toContain("from '../../utils'");
		expect(source).toContain("from '../../utils/dom'");
		expect(source).toContain("from '../../utils/image-placeholders'");
		expect(source).not.toContain('removals/');
		expect(source).not.toContain('elements/images');
		expect(source).not.toContain('stages/normalize');
		// Math LaTeX alt heuristic stays a removal-local constant.
		expect(/const LOOKS_LIKE_LATEX_RE\s*=\s*\/\\\\\[a-zA-Z\]\{2,\}\//.test(source)).toBe(true);
	});

	test('findSmallImages collects small img/svg identifiers from attributes and srcset hints', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<img src="tiny.png" width="16" height="16">
			<img srcset="https://cdn.example/icon.png?w=32 1x, https://cdn.example/icon@2x.png 2x">
			<img src="big.png" width="320" height="200">
			<svg viewBox="0 0 12 12"><circle r="6"></circle></svg>
			<svg viewBox="0 0 200 100"></svg>
		</main></body></html>`);
		const small = findSmallImages(doc, false);
		expect([...small]).toEqual(
			expect.arrayContaining([
				'src:tiny.png',
				'srcset:https://cdn.example/icon.png?w=32 1x, https://cdn.example/icon@2x.png 2x',
				'viewBox:0 0 12 12'
			])
		);
		expect(small.has('src:big.png')).toBe(false);
		expect(small.has('viewBox:0 0 200 100')).toBe(false);
	});

	test('removeSmallImages removes measured small images and unresolvable placeholders', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<img src="tiny.png" width="16" height="16">
			<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
			<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="real.jpg">
			<img src="" alt="broken">
			<img src="big.png" width="320" height="200">
		</main></body></html>`);
		const small = findSmallImages(doc, false);
		removeSmallImages(doc, small, false);
		const imgs = [...doc.querySelectorAll('img')];
		// The lazy placeholder keeps its base64 src (data-src is its lifeline);
		// the unresolvable placeholder and the source-less broken image drop.
		expect(imgs.length).toBe(2);
		expect(imgs[0]!.getAttribute('data-src')).toBe('real.jpg');
		expect(imgs[0]!.getAttribute('src')?.startsWith('data:image/gif;base64,')).toBe(true);
		expect(imgs[1]!.getAttribute('src')).toBe('big.png');
	});

	test('base64 placeholders inside <picture> survive (source srcset resolves them later)', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<picture>
				<source srcset="https://cdn.example/a.jpg">
				<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
			</picture>
		</main></body></html>`);
		const small = findSmallImages(doc, false);
		removeSmallImages(doc, small, false);
		expect(doc.querySelector('img')).not.toBeNull();
		expect(doc.querySelector('source')).not.toBeNull();
	});

	test('math/equation images are protected from small-image removal', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<img src="eq1.png" width="12" height="12" alt="\\frac{a}{b}">
			<img src="eq2.png" width="12" height="12" class="latex">
			<img src="eq3.png" width="12" height="12" data-math="true">
			<img src="eq4.png" width="12" height="12" data-defuddle-math="fallback-image">
		</main></body></html>`);
		const small = findSmallImages(doc, false);
		expect(small.size).toBe(0);
		removeSmallImages(doc, small, false);
		expect(doc.querySelectorAll('img').length).toBe(4);
	});

	test('debug logging reports found and removed counts', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			const doc = parseDocument(
				'<main><img src="tiny.png" width="8" height="8"><img src="big.png" width="400" height="300"></main>'
			);
			const small = findSmallImages(doc, true);
			expect(spy).toHaveBeenCalledWith('html2md:', 'Found small elements:', 1);
			removeSmallImages(doc, small, true);
			expect(spy).toHaveBeenCalledWith('html2md:', 'Removed small elements:', 1);
			expect(doc.querySelectorAll('img').length).toBe(1);
		} finally {
			spy.mockRestore();
		}
	});

	test('getElementIdentifier prefers data-src, then src/srcset, then id/viewBox/class', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<img src="a.png" data-src="lazy.png">
			<img srcset="s.png 1x">
			<svg id="icon"></svg>
			<svg viewBox="0 0 10 10"></svg>
			<div class="widget"></div>
			<div></div>
		</body></html>`);
		const [lazy, srcsetImg, withId, viewBoxSvg, widget, bare] = [...doc.body.children];
		expect(getElementIdentifier(lazy!)).toBe('src:lazy.png');
		expect(getElementIdentifier(srcsetImg!)).toBe('srcset:s.png 1x');
		expect(getElementIdentifier(withId!)).toBe('id:icon');
		expect(getElementIdentifier(viewBoxSvg!)).toBe('viewBox:0 0 10 10');
		expect(getElementIdentifier(widget!)).toBe('class:widget');
		expect(getElementIdentifier(bare!)).toBeNull();
	});
});
