import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorOutput
} from '../../src/sources/contracts';
import type {
	ConversationMessage,
	ConversationMetadata,
	Footnote
} from '../../src/extractors/conversation-contracts';

const LEGACY_MODULE_PATH = 'src/types/extractors.ts';
const LEGACY_BASE_PATH = 'src/extractors/_base.ts';

function listTsFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
		const full = `${dir}/${entry.name}`;
		if (entry.isDirectory()) return listTsFiles(full);
		return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
	});
}

/** Minimal local structural `SourceExtractor` (RFC-6201 Story D): the
 * contract stays usable with no shared base class anywhere.
 */
function makeStructuralExtractor(): SourceExtractor {
	return {
		canExtract: () => true,
		canExtractAsync: () => false,
		prefersAsync: () => false,
		extract: (): SourceExtractorOutput => ({ contentHtml: '<p>x</p>' }),
		extractAsync: async () => ({ contentHtml: '<p>x</p>' }),
		constructor: { name: 'StructuralProbe' },
	};
}

describe('Legacy extractor base deletion (RFC-6201 Story D, fail-closed)', () => {
	test('_base.ts no longer exists', () => {
		expect(existsSync(new URL(`../../${LEGACY_BASE_PATH}`, import.meta.url))).toBe(false);
	});

	test('no production source file references the legacy base', () => {
		const violations: string[] = [];
		for (const file of listTsFiles(new URL('../../src', import.meta.url).pathname)) {
			const source = readFileSync(file, 'utf8');
			if (/from\s+['"][^'"]*extractors\/_base['"]/.test(source)) {
				violations.push(`${file} imports the legacy base module path`);
			}
			if (/_base\b/.test(source)) {
				violations.push(`${file} references the legacy _base path`);
			}
			if (/\bBaseExtractor\b/.test(source)) {
				violations.push(`${file} references the deleted BaseExtractor base class`);
			}
			if (/\bExtractorOptions\b/.test(source)) {
				violations.push(`${file} references the deleted ExtractorOptions alias`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('SourceExtractorOptions / SourceExtractor remain the public extractor contracts', async () => {
		const options: SourceExtractorOptions = { includeReplies: false, language: 'fr' };
		expect(options.language).toBe('fr');
		const contracts = await import('../../src/sources/contracts');
		expect(typeof contracts.createSourceDocument).toBe('function');
		const extractor = makeStructuralExtractor();
		const output: SourceExtractorOutput = extractor.extract();
		const asyncOutput: SourceExtractorOutput = await extractor.extractAsync();
		expect(output.contentHtml).toBe('<p>x</p>');
		expect(asyncOutput.contentHtml).toBe('<p>x</p>');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect('content' in asyncOutput).toBe(false);
		expect('extractedContent' in asyncOutput).toBe(false);
		expect(extractor.canExtract()).toBe(true);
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
