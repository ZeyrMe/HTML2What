import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — conversation-family source ownership.
 *
 * The conversation family (`_conversation.ts` plus chatgpt/claude/gemini/grok)
 * implements the closed `SourceExtractor` contract directly and must not
 * depend on the legacy `BaseExtractor` base (`src/extractors/_base.ts`),
 * which remains in place only for the not-yet-migrated concrete extractors.
 */

const CONVERSATION_MODULES = [
	'src/extractors/_conversation.ts',
	'src/extractors/chatgpt.ts',
	'src/extractors/claude.ts',
	'src/extractors/gemini.ts',
	'src/extractors/grok.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

describe('RFC-6201 conversation-family source contract', () => {
	test.each(CONVERSATION_MODULES)('%s never imports or extends the legacy base', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/extends\s+BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
	});

	test('the four conversation extractors are structurally source extractors', async () => {
		const modules = await Promise.all([
			import('../../src/extractors/chatgpt'),
			import('../../src/extractors/claude'),
			import('../../src/extractors/gemini'),
			import('../../src/extractors/grok'),
		]);
		for (const module of modules) {
			const Constructor = Object.values(module)[0] as SourceExtractorConstructor;
			const instance: SourceExtractor = new Constructor(
				emptyDocument(),
				'https://example.com/',
			);
			expect(instance.canExtract()).toBe(false);
			expect(instance.canExtractAsync()).toBe(false);
			expect(instance.prefersAsync()).toBe(false);
			expect(typeof Constructor.name).toBe('string');
		}
	});
});

