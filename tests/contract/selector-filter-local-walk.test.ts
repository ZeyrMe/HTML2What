import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { removeBySelector } from '../../src/stages/filter/selectors';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/filter/selectors.ts';

describe('RFC-6201 Story C - selector filter local walk', () => {
	test('fail-closed: candidate collection uses local traversal instead of global selector scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('// First collect elements matching exact selectors');
		const end = source.indexOf('// Remove all collected elements in a single pass', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('fail-closed: removal protections and button handling use local traversal', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('// Remove all collected elements in a single pass');
		const body = source.slice(start);
		expect(start).toBeGreaterThan(-1);
		expect(body).not.toMatch(/\.querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('hasDescendantMatching');
		expect(body).toContain('collectDescendantMatches');
	});

	test('collects exact and partial clutter in nested detached main content', () => {
		const document = parseDocument('<html><body><main><section><nav>menu</nav><div class="advert">ad</div><p>keep</p></section></main></body></html>');
		const main = document.querySelector('main')!;
		removeBySelector(document, true, true, true, main);
		expect(main.querySelector('nav')).toBeNull();
		expect(main.querySelector('.advert')).toBeNull();
		expect(main.querySelector('p')?.textContent).toBe('keep');
	});

	test('protects footnote backrefs while unwrapping inline buttons', () => {
		const document = parseDocument(`<html><body>
			<div id="footnotes"><a class="advert footnote-backref" href="#r1">back</a></div>
			<p>before <button class="advert"><span>term</span></button> after</p>
		</body></html>`);
		removeBySelector(document, false, false, true);
		expect(document.querySelector('#footnotes .footnote-backref')).not.toBeNull();
		expect(document.querySelector('button')).toBeNull();
		expect(document.querySelector('p')?.textContent).toBe('before term after');
	});
});
