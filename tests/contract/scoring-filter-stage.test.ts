import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { findBestElement, scoreElement } from '../../src/stages/find/scoring';
import { scoreAndRemove } from '../../src/stages/filter/scoring';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — content/related-posts scoring ownership.
 *
 * The legacy content scoring algorithm moved verbatim from
 * `src/removals/scoring.ts` (zero remaining consumers) into a split layout:
 * the pure scoring/candidate abilities (`scoreElement`,
 * `findBestElement`, `ContentScore`) are find-owned in
 * `src/stages/find/scoring.ts` because find is their only production
 * consumer, while the filter-specific removal pass
 * (`scoreAndRemove` and its related-posts / card-grid / byline heuristics)
 * stays in `src/stages/filter/scoring.ts` and never calls them. The two
 * stages never import each other. The filter port keeps only
 * canonical input wiring: same `removeLowScoring` profile step key, same
 * `options.removeLowScoring` gate, same ordering, same diagnostics sink,
 * and the same mainContent/footnote/code/image/media boundaries. The find
 * stage's location module imports its sibling `./scoring` — it never
 * imports the filter stage, and the two stages never share a scoring
 * module.
 */

describe('RFC-6201 filter-stage content scoring ownership', () => {
	test('candidate scoring is find-owned, removal scoring is filter-owned, and the five-stage dependency direction is preserved', () => {
		expect(existsSync(join(srcRoot, 'removals/scoring.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'core/scoring/content.ts'))).toBe(false);
		const ports = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const stage = readFileSync(join(srcRoot, 'stages/filter/canonical-stage.ts'), 'utf8');
		const pipeline = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(ports).not.toContain("'../removals/scoring'");
		expect(ports).not.toContain('runFilterPipeline');
		expect(stage).toContain("from './pipeline'");
		expect(pipeline).toContain("from './scoring'");
		expect(pipeline).toContain("'removeLowScoring'");
		expect(pipeline).toContain('input.options.removeLowScoring');
		// find never imports the filter stage or any filter module — its
		// candidate scoring lives in the find-owned sibling module ./scoring.
		const locate = readFileSync(join(srcRoot, 'stages/find/locate.ts'), 'utf8');
		expect(locate).not.toContain("'../filter/scoring'");
		expect(locate).not.toMatch(/['"](\.\.\/)*filter\//);
		expect(locate).toContain("'./scoring'");
		// the filter stage owns the removal pass and never imports the find
		// stage (no reverse edge; no shared scoring module between them).
		const scoring = readFileSync(join(srcRoot, 'stages/filter/scoring.ts'), 'utf8');
		expect(scoring).not.toMatch(/['"](\.\.\/)*(find|stages\/find|core\/scoring)\//);
		expect(scoring).not.toContain("from '../find/");
	});

	test('scoreElement DOM access is root-scoped (no whole-tree or ancestor engine queries)', () => {
		// RFC-6201 Story C: candidate scoring traverses only the candidate
		// subtree via an explicit document-order childNodes walk plus a local
		// parentElement ancestor walk. The module must not regress to
		// getElementsByTagName / querySelector / closest, which hand control
		// back to the DOM engine's whole-tree machinery.
		const findScoring = readFileSync(join(srcRoot, 'stages/find/scoring.ts'), 'utf8')
			// strip block/line comments so the contract checks executable code,
			// not documentation that names the retired APIs.
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(findScoring).not.toMatch(/\bgetElementsByTagName\b/);
		expect(findScoring).not.toMatch(/\bgetElementsByClassName\b/);
		expect(findScoring).not.toMatch(/\.querySelector(All)?\(/);
		expect(findScoring).not.toMatch(/\.closest\(/);
	});

	test('related-posts style block is removed while main content survives', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<article>
				<p>${'Real prose content with commas, sentences, and substance. '.repeat(6)}</p>
				<p>More paragraphs of genuine article text, with additional detail.</p>
			</article>
			<div class="recommended">
				<h2>Recommended for you</h2>
				<ul><li><a href="/a">related one</a></li><li><a href="/b">related two</a></li><li><a href="/c">related three</a></li></ul>
			</div>
		</main></body></html>`);
		const main = doc.querySelector('main')!;
		scoreAndRemove(doc, false, undefined, main);
		expect(doc.querySelector('.recommended')).toBeNull();
		expect(doc.querySelector('article p')!.textContent).toContain('Real prose content');
	});

	test('elements containing mainContent are never removed', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<div class="nav sidebar widget" id="menu">
				<main><p>${'Genuine long-form article prose with commas, detail, and flow. '.repeat(10)}</p></main>
			</div>
		</body></html>`);
		const main = doc.querySelector('main')!;
		scoreAndRemove(doc, false, undefined, main);
		expect(doc.querySelector('main')).not.toBeNull();
	});

	test('code block subtrees are protected from scoring removal', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<pre><code><span class="nav menu sidebar">// int main(void) — nav menu</span></code></pre>
		</main></body></html>`);
		scoreAndRemove(doc, false, undefined, doc.querySelector('main'));
		expect(doc.querySelector('pre span')!.textContent).toContain('int main');
	});

	test('table cells are not individually removed (structural content)', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<table><tr><td>Defined in header &lt;cstddef&gt;</td></tr></table>
		</main></body></html>`);
		scoreAndRemove(doc, false, undefined, doc.querySelector('main'));
		expect(doc.querySelector('td')!.textContent).toBe('Defined in header <cstddef>');
	});

	test('footnote lists are protected from scoring removal', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<section class="footnotes"><ol><li><a href="#r1">1. See the related sources.</a></li></ol></section>
		</main></body></html>`);
		scoreAndRemove(doc, false, undefined, doc.querySelector('main'));
		expect(doc.querySelector('.footnotes ol li')).not.toBeNull();
	});

	test('removals are recorded through the sink with the scoreAndRemove step', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<p>${'Article body text with commas, sentences, and genuine substance. '.repeat(8)}</p>
			<div class="related"><ul><li><a href="/a">related one</a></li><li><a href="/b">related two</a></li></ul></div>
		</main></body></html>`);
		const sink = createRemovalDiagnosticsSink(true);
		scoreAndRemove(doc, false, sink, doc.querySelector('main'));
		const steps = sink.snapshot().map((event) => event.step);
		expect(steps).toContain('scoreAndRemove');
		expect(doc.querySelector('article p, main p')).not.toBeNull();
	});

	test('scoreElement rewards content structure and penalizes link density', () => {
		const prose = parseDocument(`<!doctype html><html><body>
			<div class="article-content"><p>${'Text with commas, prose, and paragraphs. '.repeat(10)}</p><p>Second paragraph.</p></div>
		</body></html>`);
		const nav = parseDocument(`<!doctype html><html><body>
			<div class="nav"><a href="/a">a</a><a href="/b">b</a><a href="/c">c</a></div>
		</body></html>`);
		const proseScore = scoreElement(prose.querySelector('div')!);
		const navScore = scoreElement(nav.querySelector('div')!);
		expect(proseScore).toBeGreaterThan(navScore);
		expect(proseScore).toBeGreaterThan(0);
	});

	test('findBestElement returns null below the minimum score threshold', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<table><tbody><tr>
				<td><p>tiny</p></td><td><p>${'Dense content cell with commas and long prose text. '.repeat(12)}</p></td>
			</tr></tbody></table>
		</body></html>`);
		const cells = [...doc.querySelectorAll('td')];
		const best = findBestElement(cells);
		expect(best).toBe(cells[1]);
		expect(findBestElement([cells[0]!], 5000)).toBeNull();
	});
});
