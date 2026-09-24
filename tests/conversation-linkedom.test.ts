import { describe, test, expect, vi } from 'vitest';
import { parseDocument, canonicalContentHtml } from './helpers';

/**
 * Regression test for #298.
 *
 * ConversationExtractor.extract() generates the conversation HTML directly
 * from the parsed page document (no scratch document is built anymore; the
 * RFC-6201 direct-output change removed the nested re-clean pass). linkedom
 * never needs `document.implementation.createHTMLDocument` on this path, so
 * the historical #298 crash (`this.document.implementation.
 * createHTMLDocument` being undefined) must never reappear.
 */
describe('ConversationExtractor on linkedom (#298)', () => {
	test('Claude share page extracts without crashing and uses the conversation extractor', async () => {
		const html = `<!doctype html><html><body>
			<div data-testid="user-message"><p>What is RAG?</p></div>
			<div class="font-claude-response"><div class="standard-markdown">
				<p>${'Retrieval augmented generation grounds the model. '.repeat(20)}</p>
			</div></div>
		</body></html>`;

		const doc = parseDocument(html, 'https://claude.ai/share/abc');

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const content = await canonicalContentHtml(doc, 'https://claude.ai/share/abc');

			// The extractor must not log a createHTMLDocument crash.
			const loggedCrash = errorSpy.mock.calls
				.flat()
				.some((arg) => String(arg).includes('createHTMLDocument'));
			expect(loggedCrash).toBe(false);

			// Conversation extractor output: both turns present, in order.
			expect(content).toContain('You');
			expect(content).toContain('Claude');
			expect(content).toContain('What is RAG?');
			expect(content).toContain('Retrieval augmented generation');
		} finally {
			errorSpy.mockRestore();
		}
	});
});
