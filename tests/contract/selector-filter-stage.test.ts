import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { removeBySelector } from '../../src/stages/filter/selectors';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — selector removal ownership.
 *
 * The legacy selector-based clutter removal algorithm moved verbatim from
 * `src/removals/selectors.ts` (zero remaining consumers) into the filter-stage
 * module `src/stages/filter/selectors.ts`. The filter port keeps only canonical
 * input wiring: same `removeBySelector` profile step key, same
 * `removeExactSelectors` / `removePartialSelectors` gates, same ordering and
 * diagnostics.
 */

describe('RFC-6201 filter-stage selector removal ownership', () => {
	test('legacy removals module is deleted and the port imports the stage module', () => {
		expect(existsSync(join(srcRoot, 'removals/selectors.ts'))).toBe(false);
		expect(!existsSync(join(srcRoot, 'stages/ports.ts'))).toBe(true);
		const stage = readFileSync(join(srcRoot, 'stages/filter/canonical-stage.ts'), 'utf8');
		const pipeline = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(stage).toContain("from './pipeline'");
		expect(pipeline).toContain("from './selectors'");
		expect(pipeline).toContain("'removeBySelector'");
		expect(pipeline).toContain('input.options.removeExactSelectors');
		expect(pipeline).toContain('input.options.removePartialSelectors');
	});

	test('exact selectors remove nav/footer clutter', () => {
		const doc = parseDocument(`<!doctype html><html><body><main><p>content</p></main>
			<nav>menu</nav>
			<footer>footer</footer>
		</body></html>`);
		removeBySelector(doc, false, true, false);
		expect(doc.querySelector('nav')).toBeNull();
		expect(doc.querySelector('footer')).toBeNull();
		expect(doc.querySelector('main p')!.textContent).toBe('content');
	});

	test('option gates: disabling exact removal keeps exact-match clutter', () => {
		const doc = parseDocument(`<!doctype html><html><body><main><p>content</p></main>
			<nav>menu</nav>
		</body></html>`);
		removeBySelector(doc, false, false, false);
		expect(doc.querySelector('nav')!.textContent).toBe('menu');
	});

	test('ambiguous pagination and article-header classes preserve prose but remove controls', () => {
		const doc = parseDocument(`<html><body><main>
			<div class="article-body pagination-first"><p>First paragraph.</p><p>Second paragraph.</p></div>
			<div class="article-header"><p>Third paragraph.</p><p>Fourth paragraph.</p></div>
			<div class="pagination"><a href="?page=2">Next page</a></div>
			<div class="article-header"><h1>Header title</h1><p>Short deck</p></div>
			<div class="article-header advert"><p>Advertisement.</p><p>Sponsored material.</p></div>
		</main></body></html>`);
		removeBySelector(doc, false, true, true, doc.querySelector('main'));
		expect(doc.querySelector('main')!.textContent).toContain('Second paragraph.');
		expect(doc.querySelector('main')!.textContent).toContain('Fourth paragraph.');
		expect(doc.querySelector('.pagination')).toBeNull();
		expect(doc.querySelector('h1')).toBeNull();
		expect(doc.querySelector('.advert')).toBeNull();
	});

	test('partial selectors remove class-based clutter but skip code subtrees', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<div class="advert">clutter</div>
			<p>content</p>
			<code><span class="advert">code-clutter</span></code>
		</main></body></html>`);
		removeBySelector(doc, false, false, true);
		expect([...doc.querySelectorAll('div')].map((d) => d.getAttribute('class'))).toEqual([]);
		expect(doc.querySelector('p')!.textContent).toBe('content');
		expect(doc.querySelector('code span')!.textContent).toBe('code-clutter');
	});

	test.each(['form', 'fieldset'])('%s preserves independent content while controls and other clutter are removed', tag => {
		const doc = parseDocument(`<html><body><main>
			<${tag} id="prose"><div><p>First paragraph.</p><p>Second paragraph.</p></div><input type="hidden" name="moderate"><button>Submit</button></${tag}>
			<${tag} id="thread"><article><blockquote>Post text without paragraph tags.</blockquote></article><input type="hidden" name="token"></${tag}>
			<${tag} id="code"><pre><code>const answer = 42;</code></pre></${tag}>
			<${tag} id="data"><table><tr><td>Useful data</td></tr></table></${tag}>
			<${tag} id="login"><p><label>User <input name="user"></label></p><p><label>Password <input name="password"></label></p></${tag}>
			<${tag} id="search"><label>Search <input name="q"></label><button>Go</button></${tag}>
			<${tag} id="lead"><p>Get a personal demo.</p><p>Fill out your details.</p><input name="first"><input name="last"><input name="email"></${tag}>
			<${tag} id="table-fields"><table><tr><td><input name="email"></td></tr></table></${tag}>
			<${tag} id="consent"><p>Read our privacy policy.</p><p>We use your data to provide this service.</p><p>Please confirm below.</p><input type="checkbox" name="consent"></${tag}>
			<${tag} id="report"><div>Explain why you reported this comment.</div><pre><span></span><br></pre><textarea name="reason"></textarea></${tag}>
			<${tag} class="advert"><p>Advertisement.</p><p>Sponsored material.</p></${tag}>
		</main></body></html>`);
		removeBySelector(doc, false, true, true, doc.querySelector('main'));
		expect(doc.querySelector('#prose')?.textContent).toBe('First paragraph.Second paragraph.');
		expect(doc.querySelector('#thread')?.textContent).toBe('Post text without paragraph tags.');
		expect(doc.querySelector('#code code')?.textContent).toBe('const answer = 42;');
		expect(doc.querySelector('#data td')?.textContent).toBe('Useful data');
		expect(doc.querySelector('#login')).toBeNull();
		expect(doc.querySelector('#search')).toBeNull();
		expect(doc.querySelector('#lead')).toBeNull();
		expect(doc.querySelector('#table-fields')).toBeNull();
		expect(doc.querySelector('#consent')).toBeNull();
		expect(doc.querySelector('#report')).toBeNull();
		expect(doc.querySelector('.advert')).toBeNull();
		expect(doc.querySelectorAll('input,button')).toHaveLength(0);
	});

	test('delimiter-less content-anchor ids are not partial-matched, delimited ids are', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<p id="advertnotes">anchor</p>
			<p id="advert">removed</p>
		</main></body></html>`);
		removeBySelector(doc, false, false, true);
		const ids = [...doc.querySelectorAll('p')].map((p) => p.id);
		expect(ids).toEqual(['advertnotes']);
	});

	test('elements containing mainContent are never removed', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<div class="content"><main><p>content</p></main></div>
		</body></html>`);
		const main = doc.querySelector('main')!;
		removeBySelector(doc, false, true, true, main);
		expect(doc.querySelector('main p')!.textContent).toBe('content');
	});

	test('records diagnostics through the removal sink with step and reason', () => {
		const doc = parseDocument(`<!doctype html><html><body><main><p>content</p></main>
			<nav>menu</nav>
			<div class="related-posts">more</div>
		</body></html>`);
		const sink = createRemovalDiagnosticsSink(true);
		removeBySelector(doc, false, true, true, doc.querySelector('main'), sink);
		const events = sink.snapshot().map((event) => ({ step: event.step, selector: event.selector, reason: event.reason }));
		expect(events).toContainEqual({ step: 'removeBySelector', selector: 'exact', reason: 'exact selector match' });
		expect(events.some((event) => event.step === 'removeBySelector' && typeof event.reason === 'string' && event.reason.startsWith('partial match:'))).toBe(true);
	});

	test('sink is optional and disabled sink stays lazy', () => {
		const doc = parseDocument(`<!doctype html><html><body><main><p>x</p></main><nav>y</nav></body></html>`);
		expect(() => removeBySelector(doc, false, true, false, doc.querySelector('main'), undefined)).not.toThrow();
		expect(doc.querySelector('nav')).toBeNull();
	});

	test('button with media is unwrapped by extracting the media', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<p><button class="advert"><svg></svg><img src="a.png" alt="pic"></button></p>
		</main></body></html>`);
		removeBySelector(doc, false, false, true);
		expect(doc.querySelector('button')).toBeNull();
		expect(doc.querySelector('img')!.getAttribute('alt')).toBe('pic');
	});
});
