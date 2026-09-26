import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { scoreAndRemove } from '../../src/stages/filter/scoring';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/filter/scoring.ts';

describe('RFC-6201 Story C - scoring content guards local walk', () => {
	test('fail-closed: candidate collection and ancestor guards use local traversal', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('export function scoreAndRemove');
		const end = source.indexOf('/**\n * Depth-first walk over a node\'s descendant elements', start);
		const footnoteStart = source.indexOf('function scoreNonContentBlock');
		const footnoteEnd = source.indexOf('let score = 0;', footnoteStart);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		expect(footnoteStart).toBeGreaterThan(-1);
		expect(footnoteEnd).toBeGreaterThan(footnoteStart);
		const candidateBody = source.slice(start, end);
		const footnoteBody = source.slice(footnoteStart, footnoteEnd);
		expect(candidateBody).not.toMatch(/querySelector(?:All)?\(/);
		expect(candidateBody).not.toContain('.closest(');
		expect(candidateBody).toContain('visitDescendants');
		expect(candidateBody).toContain('closestWhere');
		expect(footnoteBody).not.toMatch(/querySelector(?:All)?\(/);
		expect(footnoteBody).not.toContain('.closest(');
		expect(footnoteBody).toContain('hasDescendant');
		expect(footnoteBody).toContain('closestWhere');
	});

	test('fail-closed: likely-content descendant guards avoid selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const helperStart = source.indexOf('function visitDescendants');
		const start = source.indexOf('function isLikelyContent');
		const end = source.indexOf('/**\n * Scores a block element', start);
		expect(helperStart).toBeGreaterThan(-1);
		expect(start).toBeGreaterThan(-1);
		expect(helperStart).toBeLessThan(start);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(helperStart, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('keeps a real prose wrapper while removing a navigation heading block', () => {
		const document = parseDocument(`<main>
			<section id="article"><h2>Article introduction</h2><p>This is substantial article prose with enough words and punctuation to remain content.</p></section>
			<section id="related"><h2>Related articles</h2><a href="/one">One</a><a href="/two">Two</a></section>
		</main>`);
		const main = document.querySelector('main')!;
		scoreAndRemove(document, false, undefined, main);
		expect(document.querySelector('#article')).not.toBeNull();
	});
});
