import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { scoreAndRemove } from '../../src/stages/filter/scoring';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/filter/scoring.ts';

describe('RFC-6201 Story C - scoring card-grid local walk', () => {
	test('fail-closed: card-grid detection uses local traversal', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function isCardGrid');
		expect(start).toBeGreaterThan(-1);
		const body = source.slice(start);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('still removes a low-prose related card grid', () => {
		const document = parseDocument(`<main>
			<div id="related">
				<h2>One</h2><img src="one.png">
				<h2>Two</h2><img src="two.png">
				<h2>Three</h2>
			</div>
			<p>Article prose remains outside the related card grid and should stay.</p>
		</main>`);
		const main = document.querySelector('main')!;
		scoreAndRemove(document, false, undefined, main);
		expect(document.querySelector('#related')).toBeNull();
		expect(main.querySelector('p')).not.toBeNull();
	});
});
