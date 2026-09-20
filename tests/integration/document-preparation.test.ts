import { describe, expect, test } from 'vitest';
import { cloneDocument } from '../../src/dom/clone-document';
import { prepareDocument, type PreparationPass } from '../../src/core/input/prepare/runner';
import { createStreamingSsrPass } from '../../src/core/input/prepare/streaming-ssr';
import { parseDocument } from '../helpers';

const STREAMING_HTML = `<!doctype html><html><body><main><article>
<div class="article-body"><!--$?--><template id="B:0"></template><div class="skeleton">Loading...</div><!--/$--></div>
</article></main>
<script>$RC("B:0","S:0")</script>
<div hidden id="S:0"><p>Resolved streamed paragraph.</p></div>
</body></html>`;

function clonedDocument(html: string): Document {
	const source = parseDocument(html, 'https://example.com/stream');
	const result = cloneDocument(source);
	if (!result.ok) throw new Error(result.error.message);
	return result.document;
}

describe('RFC-2103 Story C document preparation integration', () => {
	test('resolves streaming SSR once and remains stable on repeat preparation', () => {
		const working = clonedDocument(STREAMING_HTML);
		const pass = createStreamingSsrPass();

		const first = prepareDocument(working, { passes: [pass] });
		const once = first.document.documentElement.outerHTML;
		const second = prepareDocument(working, { passes: [pass] });

		expect(first.diagnostics).toEqual([]);
		expect(second.diagnostics).toEqual([]);
		expect(once).toContain('Resolved streamed paragraph.');
		expect(once).not.toContain('Loading...');
		expect(once).not.toContain('id="B:0"');
		expect(once).not.toContain('id="S:0"');
		expect(second.document.documentElement.outerHTML).toBe(once);
	});

	test('allows the stream pass to be disabled', () => {
		const working = clonedDocument(STREAMING_HTML);
		const prepared = prepareDocument(working, { passes: [] });

		expect(prepared.diagnostics).toEqual([]);
		expect(prepared.document.querySelector('#B\\:0')).not.toBeNull();
		expect(prepared.document.querySelector('#S\\:0')).not.toBeNull();
	});

	test('records a failed pass and continues with the stream pass', () => {
		const working = clonedDocument(STREAMING_HTML);
		const broken: PreparationPass = {
			id: 'broken-preparation',
			order: 1,
			idempotent: true,
			run: () => {
				throw new Error('preparation exploded');
			}
		};

		const prepared = prepareDocument(working, {
			passes: [broken, createStreamingSsrPass()]
		});

		expect(prepared.diagnostics).toEqual([
			expect.objectContaining({
				code: 'preparation-pass-failed',
				passId: 'broken-preparation',
				message: 'preparation exploded'
			})
		]);
		expect(prepared.document.body.textContent).toContain('Resolved streamed paragraph.');
	});
});
