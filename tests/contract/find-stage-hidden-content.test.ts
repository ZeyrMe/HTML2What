import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseDocument } from '../helpers';
import {
	findLargestHiddenContentSelector,
	HIDDEN_CONTENT_MIN_WORDS
} from '../../src/stages/find/hidden-content';

/**
 * RFC-6201 find-stage hidden-content strategy contract.
 *
 * `findLargestHiddenContentSelector` moved verbatim from the extraction
 * session into the find-stage module `src/stages/find/hidden-content.ts`.
 * These tests lock the fail-closed contract of the migrated strategy:
 *
 * - same candidate scan (`HIDDEN_EXACT_SKIP_SELECTOR`) and same math-class
 *   exclusion;
 * - the strict-greatest word count wins; ties keep the first candidate;
 * - the 30-word minimum gate declines short candidates;
 * - absent body or no qualifying candidate returns `undefined` (fail-closed);
 * - the returned selector is the shared `getElementSelector` stringification;
 * - the attempt policy (src/application/extract.ts) routes through the new
 *   strategy and the session no longer owns the helper body (source lock);
 * - the new module stays inside the find-stage boundary (module lock).
 */

const PAGE_URL = 'https://example.com/hidden-content';

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

function words(n: number): string {
	return 'Hidden article paragraph text. '.repeat(n);
}

describe('RFC-6201 find-stage hidden-content strategy', () => {
	test('returns a selector for the largest qualifying hidden candidate', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="hidden" id="small">${words(8)}</div>
			<div class="hidden" id="large">${words(20)}</div>
		</body></html>`,
			PAGE_URL
		);
		expect(findLargestHiddenContentSelector(doc)).toBe('body > div#large');
	});

	test('keeps the first candidate on a word-count tie', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="hidden" id="first">${words(10)}</div>
			<div class="hidden" id="second">${words(10)}</div>
		</body></html>`,
			PAGE_URL
		);
		expect(findLargestHiddenContentSelector(doc)).toBe('body > div#first');
	});

	test('declines when the best candidate is below the 30-word gate', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="hidden">${words(5)}</div>
		</body></html>`,
			PAGE_URL
		);
		// 5 repeats of 4 words = 20 words: under the gate.
		expect(findLargestHiddenContentSelector(doc)).toBeUndefined();
	});

	test('excludes candidates whose class mentions math, even when largest', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="hidden math-heavy" id="math">${words(50)}</div>
			<div class="hidden" id="plain">${words(10)}</div>
		</body></html>`,
			PAGE_URL
		);
		expect(findLargestHiddenContentSelector(doc)).toBe('body > div#plain');
	});

	test('scans aria-hidden and [hidden] candidates too', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<section aria-hidden="true" id="gated">${words(15)}</section>
		</body></html>`,
			PAGE_URL
		);
		expect(findLargestHiddenContentSelector(doc)).toBe('body > section#gated');
	});

	test('nested hidden candidates are collected and tie-first follows document order', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>
			<div class="hidden" id="outer">${words(10)}<div class="hidden" id="inner">${words(10)}</div></div>
		</body></html>`,
			PAGE_URL
		);
		// Outer precedes inner in document order; strict-greater comparison keeps
		// the first-encountered candidate on ties.
		expect(findLargestHiddenContentSelector(doc)).toBe('body > div#outer');
	});

	test('returns undefined when there are no hidden candidates', () => {
		const doc = parseDocument(
			`<!doctype html><html><body><p>${words(50)}</p></body></html>`,
			PAGE_URL
		);
		expect(findLargestHiddenContentSelector(doc)).toBeUndefined();
	});

	test('returns undefined on an empty body without throwing', () => {
		const doc = parseDocument('<!doctype html><html><body></body></html>', PAGE_URL);
		expect(findLargestHiddenContentSelector(doc)).toBeUndefined();
	});

	test('the 30-word gate is exactly the documented threshold', () => {
		expect(HIDDEN_CONTENT_MIN_WORDS).toBe(30);
	});
});

describe('RFC-6201 hidden-content strategy migration locks (source)', () => {
	const modulePath = '../../src/stages/find/hidden-content.ts';
	const sessionPath = '../../src/application/extraction-session.ts';
	const extractPath = '../../src/application/extract.ts';

	test('the attempt policy executor calls the migrated strategy with the injected working document', () => {
		const policySource = src('../../src/application/canonical-attempt-policy.ts');
		expect(policySource).toContain("from '../stages/find/hidden-content'");
		expect(policySource).toMatch(/findLargestHiddenContentSelector\(host\.getWorkingDocument\(\)\)/);
		expect(policySource).not.toContain('session.findLargestHiddenContentSelector');
		// The use case only binds the host; it no longer runs the strategy itself.
		const extractSource = src(extractPath);
		expect(extractSource).not.toContain('findLargestHiddenContentSelector');
	});

	test('the session no longer owns the hidden-content helper body', () => {
		const sessionSource = src(sessionPath);
		expect(sessionSource).not.toContain('HIDDEN_EXACT_SKIP_SELECTOR');
		expect(sessionSource).not.toContain('findLargestHiddenContentSelector');
		expect(sessionSource).not.toContain('getElementSelector');
		expect(sessionSource).not.toContain('countWords(');
	});

	test('the module stays inside the find-stage boundary (no session/orchestrator/extractor/exporter imports)', () => {
		const moduleSource = src(modulePath);
		const specifiers = [...moduleSource.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
		expect(specifiers).toEqual(expect.arrayContaining([
			'../../constants',
			'../../utils',
			'./locate'
		]));
		for (const specifier of specifiers) {
			expect(specifier).not.toMatch(/session|orchestrator|extract|export|pipeline/);
		}
		// No host globals: the document is always the injected parameter.
		expect(moduleSource).not.toMatch(/\bwindow\.|\bdocument\./);
	});

	test('candidate scan is an explicit body-scoped childNodes DFS, not querySelectorAll', () => {
		const moduleSource = src(modulePath);
		// Story C fail-closed contract: no delegated selector-engine traversal.
		expect(moduleSource).not.toContain('querySelectorAll');
		expect(moduleSource).toMatch(/childNodes/);
		expect(moduleSource).toMatch(/\.matches\(selector\)/);
		// Root-excluding: the body itself is never a candidate.
		expect(moduleSource).not.toMatch(/body\.matches|root\.matches/);
	});
});
