import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SourceExtractorOutput } from '../../src/sources/contracts';

/** Legacy result-shape types that only the source layer contract carries now. */
const FORBIDDEN_LEGACY_RESULT_TYPES = new Set([
	'ExtractorResult',
	'ExtractorVariables',
	'ExtractedContent'
]);

/** Business types concrete extractors may still import from the legacy module. */
const ALLOWED_LEGACY_BUSINESS_TYPES = new Set([
	'ConversationMessage',
	'ConversationMetadata',
	'Footnote'
]);

function listExtractorFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
		const full = `${dir}/${entry.name}`;
		if (entry.isDirectory()) return listExtractorFiles(full);
		return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
	});
}

/** Named bindings imported from `../types/extractors` in a source file. */
function legacyTypeImports(source: string): string[] {
	const imported: string[] = [];
	const importPattern = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]\.\.\/types\/extractors['"]/g;
	let match: RegExpExecArray | null;
	while ((match = importPattern.exec(source)) !== null) {
		for (const raw of (match[1] ?? '').split(',')) {
			const name = raw.trim().replace(/^type\s+/, '');
			if (name) imported.push(name);
		}
	}
	return imported;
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

describe('Concrete extractor source-contract dependency narrowing', () => {
	test('no concrete extractor imports legacy result types from ../types/extractors', () => {
		const violations: string[] = [];
		for (const file of listExtractorFiles(new URL('../../src/extractors', import.meta.url).pathname)) {
			const source = readFileSync(file, 'utf8');
			for (const name of legacyTypeImports(source)) {
				if (FORBIDDEN_LEGACY_RESULT_TYPES.has(name)) {
					violations.push(`${file} imports legacy result type ${name}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	test('concrete extractors only import business types from ../types/extractors', () => {
		const violations: string[] = [];
		for (const file of listExtractorFiles(new URL('../../src/extractors', import.meta.url).pathname)) {
			const source = readFileSync(file, 'utf8');
			for (const name of legacyTypeImports(source)) {
				if (!ALLOWED_LEGACY_BUSINESS_TYPES.has(name)) {
					violations.push(`${file} imports unexpected binding ${name}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});
});
