import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// Load the application entry first to settle the module evaluation order
// (extractor modules and the extraction session are mutually referenced).
import './helpers/legacy-defuddle';
import { ChatGPTExtractor } from '../src/extractors/chatgpt';
import { ConversationExtractor } from '../src/extractors/_conversation';
import { parseLinkedomHTML } from '../src/utils/linkedom-compat';

/**
 * RFC-6201 Story B/C: ConversationExtractor runs its scratch-document cleanup
 * through the canonical ExtractionSession instead of re-entering the legacy
 * Defuddle facade.
 */

const extractorSource = readFileSync(
	join(__dirname, '../src/extractors/_conversation.ts'),
	'utf8'
);

describe('ConversationExtractor canonical session migration', () => {
	test('source no longer imports the legacy Defuddle facade', () => {
		expect(extractorSource).not.toContain(`from '../defuddle'`);
		expect(extractorSource).toContain("from '../application/extraction-session'");
	});

	test('ChatGPT extractor assembles ExtractorResult from the canonical stage export', () => {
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
		expect(result.variables?.title).toBeTruthy();
		expect(result.variables?.site).toBeTruthy();
		expect(result.variables?.description).toContain('2 messages');
	});

	test('a scratch document without implementation or DOMParser throws instead of degrading', () => {
		// A minimal stub document: linkedom-like, but with no
		// implementation.createHTMLDocument and no defaultView.DOMParser.
		const asDocument = (value: object): Document => value as Document;
		const stubDoc = asDocument({
			querySelectorAll: () => [],
			createElement: () => { throw new Error('not reached'); }
		});

		class StubExtractor extends ConversationExtractor {
			canExtract(): boolean { return true; }
			protected extractMessages() { return []; }
			protected getMetadata() { return { title: 't', site: 's', description: 'd', url: '', messageCount: 0 }; }
		}

		const extractor = new StubExtractor(stubDoc, 'https://example.com/c');
		expect(() => extractor.extract()).toThrow(
			'Unable to create a temporary document for conversation extraction'
		);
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
