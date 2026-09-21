import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { BaseExtractor } from '../../src/extractors/_base';
import {
	findAsyncLegacyExtractor,
	findLegacyExtractor,
	findPreferredAsyncLegacyExtractor,
	legacyExtractorId,
	runSyncLegacyExtractor,
	type LegacyExtractorHandle,
} from '../../src/sources/legacy-extractor-runtime';
import type { ExtractorResult } from '../../src/types/extractors';
import { parseDocument } from '../helpers';

const defuddleSource = readFileSync(new URL('../../src/defuddle.ts', import.meta.url), 'utf8');
const orchestratorSource = readFileSync(
	new URL('../../src/sources/selection/orchestrator.ts', import.meta.url),
	'utf8',
);

function fakeHandle(name: string): LegacyExtractorHandle {
	return {
		constructor: { name },
		canExtract: () => true,
		canExtractAsync: () => true,
		prefersAsync: () => false,
		extract: () => ({ content: '', contentHtml: '<p>fixture</p>' }),
		extractAsync: async () => ({ content: '', contentHtml: '<p>fixture</p>' }),
	};
}

class RuntimeFixtureExtractor extends BaseExtractor {
	canExtract(): boolean {
		return true;
	}

	extract(): ExtractorResult {
		return { content: '', contentHtml: '<p>fixture</p>' };
	}
}

describe('RFC-4406 Story C extractor runtime boundary', () => {
	test('core has no direct registry or concrete extractor imports', () => {
		expect(defuddleSource).not.toMatch(/from\s+['"][^'"]*extractor-registry/);
		expect(defuddleSource).not.toMatch(/from\s+['"][^'"]*extractors\//);
		expect(defuddleSource).not.toMatch(/\bExtractorRegistry\b/);
		expect(defuddleSource).not.toMatch(/\btryAsyncExtractor\b/);
		expect(defuddleSource).not.toMatch(/\bbuildExtractorResponse\b/);
		expect(defuddleSource).not.toMatch(/\bextractor\.(?:canExtract|extract|extractAsync)\s*\(/);
		expect(orchestratorSource).not.toMatch(/from\s+['"][^'"]*extractor-registry/);
		expect(orchestratorSource).not.toMatch(/from\s+['"][^'"]*extractors\//);
	});

	test('runtime adapter forwards all registry finder arguments unchanged', () => {
		const document = parseDocument('<html><body></body></html>', 'https://boundary.test/page');
		const schema = { '@type': 'Article' };
		const options = { includeReplies: false, language: 'zh-CN' as const };
		const sync = vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(null);
		const asyncFinder = vi.spyOn(ExtractorRegistry, 'findAsyncExtractor').mockReturnValue(null);
		const preferred = vi
			.spyOn(ExtractorRegistry, 'findPreferredAsyncExtractor')
			.mockReturnValue(null);

		expect(findLegacyExtractor(document, document.URL, schema, options)).toBeNull();
		expect(findAsyncLegacyExtractor(document, document.URL, schema, options)).toBeNull();
		expect(findPreferredAsyncLegacyExtractor(document, document.URL, schema, options)).toBeNull();
		expect(sync).toHaveBeenCalledWith(document, document.URL, schema, options);
		expect(asyncFinder).toHaveBeenCalledWith(document, document.URL, schema, options);
		expect(preferred).toHaveBeenCalledWith(document, document.URL, schema, options);
});

	test('stable handle identity stays outside the BaseExtractor class', () => {
		expect(legacyExtractorId(fakeHandle('GitHubExtractor'))).toBe('github');
		expect(legacyExtractorId(fakeHandle('FixtureExtractor'))).toBe('fixture');
	});

	test('sync execution is adapted at the runtime boundary', () => {
		const document = parseDocument('<html><body><article id="target">Selected</article></body></html>', 'https://boundary.test/page');
		const fixture = new RuntimeFixtureExtractor(document, document.URL, { '@type': 'Article' }, {});
		const finder = vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(fixture);
		const result = runSyncLegacyExtractor(document, document.URL, { '@type': 'Article' }, {});

		expect(result.kind).toBe('stage');
		if (result.kind !== 'stage') throw new Error('expected a source stage');
		expect(result.extractorId).toBe('runtimefixture');
		expect(result.stage.kind).toBe('html');
		expect(Object.isFrozen(result)).toBe(true);
		expect(finder).toHaveBeenCalledWith(document, document.URL, { '@type': 'Article' }, {});
	});
});
