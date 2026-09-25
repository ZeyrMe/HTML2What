import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	findContentStart,
	isAboveContentStart
} from '../../src/stages/filter/content-boundary';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');
const portsSource = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
const contentPatternsSource = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');

/**
 * RFC-6201 batch — content-start boundary ownership.
 *
 * The legacy root-level module `src/content-boundary.ts` (a real DOM
 * algorithm: title anchoring + TreeWalker prose-candidate detection +
 * container drill-down) moved verbatim into the filter-stage module
 * `src/stages/filter/content-boundary.ts` — its only production consumer is
 * the filter-stage content-pattern removal pass. No forwarder, no alias.
 */

const longProse = Array.from({ length: 5 }, (_, i) =>
	`<p>Paragraph ${i} of ordinary article prose that keeps going long enough to establish a real content body for the boundary heuristic, with sentence punctuation and several words.`
).join('');

describe('RFC-6201 filter-stage content-boundary ownership', () => {
	test('legacy root-level module is deleted and no production path references it', () => {
		expect(existsSync(join(srcRoot, 'content-boundary.ts'))).toBe(false);
		expect(portsSource).not.toMatch(/content-boundary/);
		// The only stage-module reference is the sibling import inside the filter boundary.
		expect(contentPatternsSource).toMatch(/from '\.\/content-boundary'/);
		expect(contentPatternsSource).not.toMatch(/\.\.\/\.\.\/content-boundary/);
	});

	test('module depends only inward (shared utils), no reverse stage/session dependencies', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-boundary.ts'), 'utf8');
		const imports = Array.from(source.matchAll(/from '([^']+)'/g), (m) => m[1] ?? '');
		for (const specifier of imports) {
			expect(specifier.startsWith('./')).toBe(false);
			expect(specifier).toMatch(/^\.\.\/\.\.\/(utils|constants)/);
		}
		expect(source).not.toMatch(/application|orchestrator|extractors|exporters/);
	});

	test('anchors on the title heading and returns the first leaf prose block after it', () => {
		const doc = parseDocument(`<html><body><article>
			<div><span id="eyebrow">Announcements</span></div>
			<h1 id="title">My Title</h1>
			<div id="meta">By Jane Smith, Mar 4th 2026</div>
			<p id="body">This is the real article prose. It has more than seven words, a period, and no links.</p>
		</article></body></html>`);
		const main = doc.querySelector('article')!;
		const start = findContentStart(main, 'My Title');
		expect(start?.id).toBe('body');
	});

	test('prefers the leaf paragraph over an enclosing wrapper container', () => {
		const doc = parseDocument(`<html><body><article>
			<h1 id="title">My Title</h1>
			<section id="wrapper">
				<p id="body">Wrapped prose paragraph that clearly qualifies as a leaf candidate with enough words and punctuation.</p>
			</section>
		</article></body></html>`);
		const main = doc.querySelector('article')!;
		const start = findContentStart(main, 'My Title');
		expect(start?.id).toBe('body');
	});

	test('drills into a single qualifying container child', () => {
		const doc = parseDocument(`<html><body><article>
			<section id="outer"><div id="inner">
				<p id="body">Prose inside a drilled container. Multiple words of real content with punctuation here.</p>
			</div></section>
		</article></body></html>`);
		const main = doc.querySelector('article')!;
		const start = findContentStart(main, 'Absent Title');
		expect(start?.id).toBe('body');
	});

	test('returns null when no candidate qualifies (fail-closed, no guessed root)', () => {
		const doc = parseDocument('<html><body><article><nav>short</nav></article></body></html>');
		const main = doc.querySelector('article')!;
		expect(findContentStart(main, 'Missing')).toBeNull();
	});

	test('retries from the top when nothing qualifies after an anchored title', () => {
		const doc = parseDocument(`<html><body><article>
			<h1 id="title">My Title</h1>
			<p id="before-title">Prose that appears before the title but still qualifies as the content start when nothing follows it. Enough words.</p>
		</article></body></html>`);
		const main = doc.querySelector('article')!;
		// The prose precedes the anchor; the anchored walk finds nothing and the
		// retry-from-top walk must locate it instead of returning null.
		const start = findContentStart(main, 'My Title');
		expect(start?.id).toBe('before-title');
	});

	test('isAboveContentStart is document-order based and null-safe', () => {
		const doc = parseDocument(`<html><body><article>
			<p id="a">First prose paragraph with enough words and punctuation to qualify.</p>
			<p id="b">Second prose paragraph with enough words and punctuation to qualify.</p>
		</article></body></html>`);
		const a = doc.getElementById('a')!;
		const b = doc.getElementById('b')!;
		expect(isAboveContentStart(a, b)).toBe(true);
		expect(isAboveContentStart(b, a)).toBe(false);
		expect(isAboveContentStart(a, a)).toBe(false);
		// No boundary means "no signal", never a removal opportunity.
		expect(isAboveContentStart(a, null)).toBe(false);
	});
});
