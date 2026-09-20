import { describe, expect, test } from 'vitest';
import { cloneDocument } from '../../src/dom/clone-document';
import { createShadowDomPass } from '../../src/core/input/prepare/shadow-dom';
import { parseDocument } from '../helpers';

const HTML = `<!doctype html><html><body><article>
<p>Stable article text.</p>
<div id="declarative-host"><template shadowrootmode="open"><p>Declarative shadow text.</p></template></div>
<div id="imperative-host"></div>
</article></body></html>`;

describe.each(['linkedom', 'jsdom'])('RFC-2103 Story B shadow preparation (%s)', implementation => {
	test('flattens open shadow content without mutating the source and is repeatable', () => {
		const source = parseDocument(HTML, 'https://example.com/shadow');
		const imperativeHost = source.querySelector('#imperative-host') as HTMLElement;
		imperativeHost.attachShadow({ mode: 'open' }).innerHTML = '<p>Imperative shadow text.</p>';
		const sourceBefore = source.documentElement.outerHTML;
		const cloneResult = cloneDocument(source);

		expect(cloneResult.ok).toBe(true);
		if (!cloneResult.ok) return;
		const pass = createShadowDomPass(source);
		expect(pass.idempotent).toBe(true);

		pass.run(cloneResult.document);
		const once = cloneResult.document.body.textContent ?? '';
		pass.run(cloneResult.document);
		const twice = cloneResult.document.body.textContent ?? '';

		expect(once).toContain('Declarative shadow text.');
		expect(once).toContain('Imperative shadow text.');
		expect(twice).toBe(once);
		expect(source.documentElement.outerHTML).toBe(sourceBefore);
	});
});
