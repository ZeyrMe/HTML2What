import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ChatGPTExtractor } from '../src/extractors/chatgpt';
import { ConversationExtractor } from '../src/extractors/_conversation';
import { parseLinkedomHTML } from '../src/utils/linkedom-compat';
import { countHtmlWords } from '../src/utils';

/**
 * RFC-6201: ConversationExtractor returns its generated HTML directly as
 * SourceExtractorOutput. It no longer re-enters ExtractionSession on a scratch
 * document; sanitization stays owned by the main application extraction path.
 */

const extractorSource = readFileSync(
	join(__dirname, '../src/extractors/_conversation.ts'),
	'utf8'
);

describe('ConversationExtractor direct-output migration', () => {
	test('source has zero ExtractionSession import or re-entry', () => {
		expect(extractorSource).not.toContain("from '../defuddle'");
		expect(extractorSource).not.toContain('extraction-session');
		expect(extractorSource).not.toContain('ExtractionSession');
		expect(extractorSource).not.toContain('runAttemptCanonical');
		expect(extractorSource).not.toContain('createTemporaryDocument');
		expect(extractorSource).not.toContain('createHTMLDocument');
		expect(extractorSource).not.toContain('DOMParser');
	});

	test('ChatGPT extractor returns canonical fields with raw conversation HTML', () => {
		const html = `<!doctype html><html><body>
			<div data-testid="conversation-turn-1">
				<h4 class="sr-only">You said:</h4>
				<div data-message-author-role="user"><div><p>Hello there</p></div></div>
			</div>
			<div data-testid="conversation-turn-2">
				<h5 class="sr-only">ChatGPT said:</h5>
				<div data-message-author-role="assistant"><div><p>General Kenobi</p></div></div>
			</div>
		</body></html>`;

		const doc = parseLinkedomHTML(html, 'https://chatgpt.com/c/abc');
		const extractor = new ChatGPTExtractor(doc, 'https://chatgpt.com/c/abc');
		expect(extractor.canExtract()).toBe(true);

		const result = extractor.extract();

		expect(result.content).toContain('Hello there');
		expect(result.content).toContain('General Kenobi');
		expect(result.contentHtml).toBe(result.content);
		expect(result.extractedContent?.messageCount).toBe('2');
		expect(result.variables?.wordCount).toMatch(/^\d+$/);
		expect(Number(result.variables?.wordCount)).toBeGreaterThan(0);
		// Word count comes from the shared HTML word-count utility
		expect(result.variables?.wordCount).toBe(
			String(countHtmlWords(result.content as string))
		);
		expect(result.variables?.title).toBeTruthy();
		expect(result.variables?.site).toBeTruthy();
		expect(result.variables?.description).toContain('2 messages');
	});

	test('a stub document with no implementation or DOMParser needs no scratch document', () => {
		// A minimal stub document: linkedom-like, but with no
		// implementation.createHTMLDocument and no defaultView.DOMParser.
		const asDocument = (value: object): Document => value as Document;
		const stubDoc = asDocument({
			querySelectorAll: () => [],
			createElement: () => { throw new Error('not reached'); }
		});

		class StubExtractor extends ConversationExtractor {
			canExtract(): boolean { return true; }
			protected extractMessages() {
				return [{ author: 'You', content: 'Hello from a stub' }];
			}
			protected getMetadata() { return { title: 't', site: 's', description: 'd', url: '', messageCount: 1 }; }
		}

		const result = new StubExtractor(stubDoc, 'https://example.com/c').extract();
		expect(result.content).toContain('Hello from a stub');
		expect(Number(result.variables?.wordCount)).toBeGreaterThan(0);
	});

	test('empty conversations still produce a canonical result shape', () => {
		const html = `<!doctype html><html><body></body></html>`;
		const doc = parseLinkedomHTML(html, 'https://chatgpt.com/c/empty');

		class EmptyExtractor extends ConversationExtractor {
			canExtract(): boolean { return true; }
			protected extractMessages() { return []; }
			protected getMetadata() { return { title: '', site: 'chatgpt.com', description: '', url: '', messageCount: 0 }; }
		}

		const result = new EmptyExtractor(doc, 'https://chatgpt.com/c/empty').extract();
		expect(result.extractedContent?.messageCount).toBe('0');
		expect(result.variables?.title).toBe('Conversation');
		expect(result.variables?.wordCount).toBe('');
	});
});
