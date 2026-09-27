import { describe, expect, test, vi, afterEach, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseDocument } from '../helpers';
import { normalizeAttributeCasing } from '../../src/core/input/prepare/attribute-casing';
import {
	applyMobileStyles,
	evaluateMobileStyles,
	type MobileStyleChange
} from '../../src/core/input/prepare/mobile-styles';
import { removeImages } from '../../src/core/input/prepare/remove-images';
import { MOBILE_WIDTH } from '../../src/constants';

/**
 * RFC-6201 Story D batch — input-preparation host-helper contracts.
 *
 * `normalizeAttributeCasing` (srcSet → srcset), `evaluateMobileStyles` /
 * `applyMobileStyles` (mobile media-query style replay) and `removeImages`
 * moved verbatim from the extraction session's private host helpers into
 * `src/core/input/prepare/`. These tests lock:
 *
 * - the migrated strategy behavior (CSSOM-less, cross-origin, breakpoint
 *   covering/non-covering, debug logging, invalid selector, srcSet
 *   normalization, removeImages) is unchanged;
 * - the session routes through the new modules and no longer owns the
 *   helper bodies (source-level lock);
 * - the new modules stay inside the input-preparation boundary
 *   (module-boundary lock).
 */

const PAGE_URL = 'https://example.com/input-preparation';

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

// ---------------------------------------------------------------------------
// CSSOM fakes: the engine probes the CSS constructors through `typeof` and
// `instanceof`, so the tests install minimal host-global stand-ins.
// ---------------------------------------------------------------------------

class FakeCSSStyleRule {
	constructor(
		readonly selectorText: string,
		readonly style: { cssText: string }
	) {}
}

class FakeCSSMediaRule {
	constructor(
		readonly conditionText: string,
		readonly cssRules: unknown[]
	) {}
}

const mediaRuleCtor = (globalThis as Record<string, unknown>).CSSMediaRule;
const styleRuleCtor = (globalThis as Record<string, unknown>).CSSStyleRule;

beforeAll(() => {
	(globalThis as Record<string, unknown>).CSSMediaRule = FakeCSSMediaRule;
	(globalThis as Record<string, unknown>).CSSStyleRule = FakeCSSStyleRule;
});

afterAll(() => {
	(globalThis as Record<string, unknown>).CSSMediaRule = mediaRuleCtor;
	(globalThis as Record<string, unknown>).CSSStyleRule = styleRuleCtor;
});

afterEach(() => {
	vi.restoreAllMocks();
});

function withStyleSheets(doc: Document, sheets: unknown[]): Document {
	Object.defineProperty(doc, 'styleSheets', {
		configurable: true,
		value: sheets
	});
	return doc;
}

describe('RFC-6201 input-preparation attribute casing', () => {
	test('renames srcSet → srcset on img and source, preserving values', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<img srcSet="a.png 1x, b.png 2x" src="a.png">
			<video><source srcSet="v.webm" src="v.webm"></video>
			<img src="c.png">
		</body></html>`,
			PAGE_URL
		);
		normalizeAttributeCasing(doc.body!);
		const targets = doc.body!.querySelectorAll('img, source');
		const first = targets[0] as Element;
		const source = targets[1] as Element;
		const third = targets[2] as Element;
		expect(first.getAttribute('srcset')).toBe('a.png 1x, b.png 2x');
		// HTML DOMs may ASCII-case-fold hasAttribute() queries. Inspect the
		// stored attribute names so this asserts the actual canonical output.
		expect(Array.from(first.attributes).some(attribute => attribute.name === 'srcSet')).toBe(false);
		expect(source.getAttribute('srcset')).toBe('v.webm');
		expect(third.getAttribute('srcset')).toBe(null);
	});

	test('re-running on an already normalized tree is a no-op', () => {
		const doc = parseDocument('<!doctype html><html><body><img srcSet="a.png"></body></html>', PAGE_URL);
		normalizeAttributeCasing(doc.body!);
		const value = doc.body!.querySelector('img')!.getAttribute('srcset');
		normalizeAttributeCasing(doc.body!);
		expect(doc.body!.querySelector('img')!.getAttribute('srcset')).toBe(value);
	});
});

describe('RFC-6201 input-preparation mobile style evaluation', () => {
	test('returns an empty array when the document has no CSSOM', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', PAGE_URL);
		expect(evaluateMobileStyles(doc, false)).toEqual([]);
	});

	test('collects declarations of covering max-width media rules', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', PAGE_URL);
		withStyleSheets(doc, [
			{
				cssRules: [
					new FakeCSSMediaRule(`(max-width: ${MOBILE_WIDTH + 200}px)`, [
						new FakeCSSStyleRule('.sidebar', {
							cssText: 'display: none;'
						})
					])
				]
			}
		]);
		expect(evaluateMobileStyles(doc, false)).toEqual([{ selector: '.sidebar', styles: 'display: none;' }]);
	});

	test('ignores breakpoints narrower than the mobile width and non-media rules', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', PAGE_URL);
		withStyleSheets(doc, [
			{
				cssRules: [
					new FakeCSSMediaRule(`(max-width: ${MOBILE_WIDTH - 1}px)`, [
						new FakeCSSStyleRule('.narrow', {
							cssText: 'display: none;'
						})
					]),
					new FakeCSSStyleRule('.plain', { cssText: 'color: red;' }),
					new FakeCSSMediaRule('(min-width: 400px)', [
						new FakeCSSStyleRule('.min', {
							cssText: 'color: blue;'
						})
					])
				]
			}
		]);
		expect(evaluateMobileStyles(doc, false)).toEqual([]);
	});

	test('skips cross-origin stylesheets silently (SecurityError on rule access)', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', PAGE_URL);
		const crossOrigin = {
			get cssRules(): unknown {
				throw new DOMException('blocked', 'SecurityError');
			}
		};
		withStyleSheets(doc, [
			crossOrigin,
			{
				cssRules: [
					new FakeCSSMediaRule(`(max-width: ${MOBILE_WIDTH}px)`, [
						new FakeCSSStyleRule('.ok', {
							cssText: 'display: none;'
						})
					])
				]
			}
		]);
		expect(evaluateMobileStyles(doc, false)).toEqual([{ selector: '.ok', styles: 'display: none;' }]);
	});
});

describe('RFC-6201 input-preparation mobile style application', () => {
	test('appends declarations to the inline style of matched elements', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="sidebar" style="color: red">x</div>
			<div class="sidebar">y</div>
			<p>keep</p>
		</body></html>`,
			PAGE_URL
		);
		const styles: MobileStyleChange[] = [{ selector: '.sidebar', styles: 'display: none;' }];
		applyMobileStyles(doc, styles);
		const sidebars = doc.body!.querySelectorAll('.sidebar');
		const first = sidebars[0] as Element;
		const second = sidebars[1] as Element;
		expect(first.getAttribute('style')).toBe('color: reddisplay: none;');
		expect(second.getAttribute('style')).toBe('display: none;');
		expect(doc.body!.querySelector('p')!.getAttribute('style')).toBe(null);
	});

	test('an invalid selector logs an error and later entries still apply', () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', PAGE_URL);
		const throwingStub: unknown = {
			querySelectorAll: (selector: string) => {
				if (selector === 'div >>>') throw new Error('bad selector');
				return doc.querySelectorAll(selector);
			}
		};
		const throwingDoc = throwingStub as Document;
		applyMobileStyles(throwingDoc, [
			{ selector: 'div >>>', styles: 'color: red;' },
			{ selector: 'p', styles: 'display: none;' }
		]);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toBe('html2md');
		expect(errorSpy.mock.calls[0]?.[1]).toBe('Error applying styles for selector:');
		expect(doc.body!.querySelector('p')!.getAttribute('style')).toBe('display: none;');
	});
});

describe('RFC-6201 input-preparation image removal', () => {
	test('removes every img and leaves other elements untouched', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<p>before <img src="a.png"> mid</p>
			<video><source src="v.mp4"></video>
			<img src="b.png">
		</body></html>`,
			PAGE_URL
		);
		removeImages(doc);
		expect(doc.getElementsByTagName('img').length).toBe(0);
		expect(doc.body!.querySelector('p')!.textContent).toContain('mid');
		expect(doc.body!.querySelector('source')).not.toBe(null);
		expect(doc.body!.querySelector('video')).not.toBe(null);
	});
});

describe('RFC-6201 input-preparation runtime routing (source lock)', () => {
	test('the runtime layer imports the migrated helper modules instead of owning them', () => {
		const runtimeSource = src('../../src/application/runtime.ts');
		expect(runtimeSource).toContain('../core/input/prepare/attribute-casing');
		expect(runtimeSource).toContain('../core/input/prepare/shadow-dom');
		expect(runtimeSource).toContain('../core/input/prepare/streaming-ssr');
		const attemptSource = src('../../src/application/canonical-attempt-execution.ts');
		expect(attemptSource).toContain("from '../core/input/prepare/mobile-styles'");
		expect(attemptSource).toContain("from '../core/input/prepare/remove-images'");
		// RFC-7201 Story C: the private host-helper bodies stay retired from
		// every runtime-layer module (the session shell is deleted).
		for (const runtimeModule of ['../../src/application/runtime.ts', '../../src/application/runtime-hosts.ts']) {
			const moduleSource = src(runtimeModule);
			expect(moduleSource).not.toContain('_normalizeAttributes');
			expect(moduleSource).not.toContain('_evaluateMediaQueries');
			expect(moduleSource).not.toContain('private applyMobileStyles');
			expect(moduleSource).not.toContain('private removeImages');
			expect(moduleSource).not.toContain('MOBILE_WIDTH');
			expect(moduleSource).not.toContain('extraction-session');
		}
	});

	test('evaluation stays bound to the read-only source document, cached across attempts', () => {
		const attemptSource = src('../../src/application/canonical-attempt-execution.ts');
		expect(attemptSource).toMatch(/evaluateMobileStyles\(host\.getSourceDocument\(\),\s*host\.isDebug\(\)\)/);
		// The cache preparation and host binding are owned by the canonical
		// attempt helper; the assembly helper consumes its resolved values.
		const assemblySource = src('../../src/application/canonical-attempt-assembly.ts');
		expect(assemblySource).toMatch(/applyMobileStyles\(\s*clone,\s*host\.getMobileStyles\(\)\s*\)/);
	});

	test('preparation normalizes attribute casing on the working document only', async () => {
		const { prepareExtractionRuntime } = await import('../../src/application/runtime');
		const doc = parseDocument(
			'<!doctype html><html><body><article><p>text words here</p><img srcSet="a.png"></article></body></html>',
			PAGE_URL
		);
		const runtime = prepareExtractionRuntime(doc, {});
		expect(doc.body!.querySelector('img')!.getAttribute('srcSet')).toBe('a.png');
		expect(runtime.doc.body!.querySelector('img')!.getAttribute('srcset')).toBe('a.png');
	});

	test('removeImages option routes to the migrated module before the attempt', async () => {
		const { prepareExtractionRuntime } = await import('../../src/application/runtime');
		const { runCanonicalAttemptOnRuntime } = await import('../../src/application/runtime-hosts');
		const doc = parseDocument(
			`<!doctype html><html><body><article>
			<p>${'meaningful article text '.repeat(40)}</p>
			<img src="https://example.com/pic.png">
		</article></body></html>`,
			PAGE_URL
		);
		const runtime = prepareExtractionRuntime(doc, { removeImages: true });
		const result = runCanonicalAttemptOnRuntime(runtime);
		expect(result.contentHtml).not.toContain('<img');
	});
});

describe('RFC-6201 input-preparation module boundary (module lock)', () => {
	const modules = [
		['../../src/core/input/prepare/attribute-casing.ts'],
		['../../src/core/input/prepare/mobile-styles.ts'],
		['../../src/core/input/prepare/remove-images.ts']
	];

	test('migrated modules only depend on the shared constants and sibling passes', () => {
		for (const entry of modules) {
			const module = entry[0] as string;
			const source = src(module);
			const specifiers = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
			for (const specifier of specifiers) {
				const allowed =
					specifier.startsWith('./') || specifier === '../../../constants' || specifier === '../constants';
				if (!allowed) {
					throw new Error(`${module} imports forbidden dependency '${specifier}'`);
				}
				expect(allowed).toBe(true);
			}
		}
	});

	test('the migrated modules contain no concrete DOM imports or host globals', async () => {
		const { execFileSync } = await import('child_process');
		const output = execFileSync(process.execPath, ['scripts/check-dom-boundaries.mjs'], {
			encoding: 'utf8'
		});
		expect(output).toContain('DOM-boundary gate passed');
	});
});
