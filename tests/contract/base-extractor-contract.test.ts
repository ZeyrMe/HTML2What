import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SourceExtractorOutput } from '../../src/sources/contracts';
import type {
	ConversationMessage,
	ConversationMetadata,
	Footnote
} from '../../src/extractors/conversation-contracts';

const LEGACY_MODULE_PATH = 'src/types/extractors.ts';

function listTsFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
		const full = `${dir}/${entry.name}`;
		if (entry.isDirectory()) return listTsFiles(full);
		return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
	});
}

describe('BaseExtractor source-contract dependency narrowing', () => {
	test('_base.ts does not import the legacy extractor types module', () => {
		const source = readFileSync(new URL('../../src/extractors/_base.ts', import.meta.url), 'utf8');
		expect(source).not.toContain('../types/extractors');
		expect(source).not.toMatch(/from\s+'..\/types\/extractors'/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('BaseExtractor.extract() return type satisfies SourceExtractorOutput', async () => {
		const { BaseExtractor } = await import('../../src/extractors/_base');
		class ProbeExtractor extends BaseExtractor {
			canExtract(): boolean {
				return true;
			}

			extract(): SourceExtractorOutput {
				return {
					content: '<p>probe</p>',
					contentHtml: '<p>probe</p>',
					contentSelector: 'body',
					extractedContent: { title: 'Probe' },
					variables: { site: 'probe' }
				};
			}
		}
		const probe = new ProbeExtractor({} as Document, 'https://probe.example/x');
		const output: SourceExtractorOutput = probe.extract();
		expect(output.contentHtml).toBe('<p>probe</p>');
		const asyncOutput: SourceExtractorOutput = await probe.extractAsync();
		expect(asyncOutput.contentHtml).toBe('<p>probe</p>');
	});
});

describe('Legacy extractor types module deletion (RFC-6201)', () => {
	test('src/types/extractors.ts no longer exists', () => {
		expect(existsSync(new URL(`../../${LEGACY_MODULE_PATH}`, import.meta.url))).toBe(false);
	});

	test('no production source file imports the legacy module path', () => {
		const violations: string[] = [];
		for (const file of listTsFiles(new URL('../../src', import.meta.url).pathname)) {
			const source = readFileSync(file, 'utf8');
			if (/from\s+['"][^'"]*types\/extractors['"]/.test(source)) {
				violations.push(`${file} imports the legacy module path`);
			}
			if (/\bExtractorResult\b|\bExtractorVariables\b|\bExtractedContent\b/.test(source)) {
				violations.push(`${file} references a deleted legacy result type`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('no concrete extractor references the legacy module path or deleted types', () => {
		const violations: string[] = [];
		for (const file of listTsFiles(new URL('../../src/extractors', import.meta.url).pathname)) {
			const source = readFileSync(file, 'utf8');
			if (source.includes('types/extractors')) {
				violations.push(`${file} references the legacy module path`);
			}
			if (/\bExtractorResult\b|\bExtractorVariables\b|\bExtractedContent\b/.test(source)) {
				violations.push(`${file} references a deleted legacy result type`);
			}
		}
		expect(violations).toEqual([]);
	});
});

describe('Conversation extractor-local contracts', () => {
	test('conversation business types are importable from the extractor-local contract module', async () => {
		const contracts = await import('../../src/extractors/conversation-contracts');
		expect(typeof contracts).toBe('object');
		const message: ConversationMessage = {
			author: 'user',
			content: 'hello',
			metadata: { role: 'user' }
		};
		const metadata: ConversationMetadata = {
			title: 't',
			site: 's',
			url: 'https://example.com/c',
			messageCount: 1
		};
		const footnote: Footnote = { url: 'https://example.com', text: 'note' };
		expect(message.author).toBe('user');
		expect(metadata.messageCount).toBe(1);
		expect(footnote.text).toBe('note');
	});

	test('conversation extractors import business types from the local contract module', () => {
		const conversationExtractors = ['_conversation.ts', 'chatgpt.ts', 'claude.ts', 'gemini.ts', 'grok.ts'];
		for (const name of conversationExtractors) {
			const source = readFileSync(new URL(`../../src/extractors/${name}`, import.meta.url), 'utf8');
			expect(source).toContain("from './conversation-contracts'");
		}
	});
});
