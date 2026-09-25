/**
 * RFC-6201 Story B: canonical attempt pre-context resolution isolation.
 *
 * The schema.org / meta-tags / metadata cache preparation and the
 * `removeImages` option handling that used to live inline in
 * `runAttemptCanonical` is now the pure application helper
 * `src/application/canonical-attempt-precontext.ts`. These tests pin its
 * contract (resolution order, single extraction per miss, cache-hit reuse,
 * returned values are the cached instances, removeImages only when requested)
 * and fail closed on contract drift (no session/extractor-implementation/
 * public-facade dependency, session delegates the preparation, no
 * compatibility aliases).
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	resolveCanonicalAttemptPrecontext,
	type CanonicalAttemptPrecontextHost
} from '../../src/application/canonical-attempt-precontext';
import type { MetaTagItem } from '../../src/types';
import type { ExtractionMetadataSnapshot } from '../../src/application/canonical-stage-metadata';

interface RecorderHost {
	calls: string[];
	schemaOrgExtracted: boolean;
	schemaOrgData: unknown;
	metaTagsCache: MetaTagItem[] | undefined;
	metadataCache: ExtractionMetadataSnapshot | undefined;
	metadataInputs: [unknown, MetaTagItem[]] | undefined;
}

function makeMetadata(): ExtractionMetadataSnapshot {
	return {
		title: 'Test',
		description: '',
		author: '',
		published: '',
		site: 'Test Site',
		language: '',
		image: ''
	};
}

function makeHost(): RecorderHost {
	return {
		calls: [],
		schemaOrgExtracted: false,
		schemaOrgData: undefined,
		metaTagsCache: undefined,
		metadataCache: undefined,
		metadataInputs: undefined
	};
}

function bindHost(recorder: RecorderHost, removeImagesFlag = false): CanonicalAttemptPrecontextHost {
	const schemaOrg = { '@type': 'Article' };
	const metaTags: MetaTagItem[] = [{ name: 'author', content: 'a' }];
	const metadata = makeMetadata();
	return {
		getCachedSchemaOrgData: () => {
			recorder.calls.push('get-schema');
			return recorder.schemaOrgExtracted ? recorder.schemaOrgData : undefined;
		},
		cacheSchemaOrgData: (data) => {
			recorder.calls.push('cache-schema');
			recorder.schemaOrgData = data;
			recorder.schemaOrgExtracted = true;
		},
		extractSchemaOrgData: () => {
			recorder.calls.push('extract-schema');
			return schemaOrg;
		},
		getCachedMetaTags: () => {
			recorder.calls.push('get-meta-tags');
			return recorder.metaTagsCache;
		},
		cacheMetaTags: (tags) => {
			recorder.calls.push('cache-meta-tags');
			recorder.metaTagsCache = tags;
		},
		collectMetaTags: () => {
			recorder.calls.push('collect-meta-tags');
			return metaTags;
		},
		getCachedMetadata: () => {
			recorder.calls.push('get-metadata');
			return recorder.metadataCache;
		},
		cacheMetadata: (extracted) => {
			recorder.calls.push('cache-metadata');
			recorder.metadataCache = extracted;
		},
		extractMetadata: (schemaOrgData, pageMetaTags) => {
			recorder.calls.push('extract-metadata');
			// The metadata extraction consumes exactly the resolved
			// schema.org data and meta tags.
			recorder.metadataInputs = [schemaOrgData, pageMetaTags];
			return metadata;
		},
		shouldRemoveImages: () => {
			recorder.calls.push('should-remove-images');
			return removeImagesFlag;
		},
		removeImages: () => {
			recorder.calls.push('remove-images');
		}
	};
}

describe('RFC-6201 canonical attempt pre-context', () => {
	test('resolves schema.org, meta tags, then metadata, caching each once; removeImages gated on the option', () => {
		const recorder = makeHost();
		const result = resolveCanonicalAttemptPrecontext(bindHost(recorder, true));
		expect(recorder.calls).toEqual([
			'get-schema',
			'extract-schema',
			'cache-schema',
			'get-meta-tags',
			'collect-meta-tags',
			'cache-meta-tags',
			'get-metadata',
			'extract-metadata',
			'cache-metadata',
			'should-remove-images',
			'remove-images'
		]);
		expect(result.schemaOrgData).toEqual({ '@type': 'Article' });
		expect(result.pageMetaTags).toBe(recorder.metaTagsCache);
		expect(result.metadata).toBe(recorder.metadataCache);
	});

	test('removeImages is not invoked when the option is off', () => {
		const recorder = makeHost();
		resolveCanonicalAttemptPrecontext(bindHost(recorder, false));
		expect(recorder.calls).not.toContain('remove-images');
		expect(recorder.metadataInputs?.[0]).toEqual({ '@type': 'Article' });
		expect(recorder.metadataInputs?.[1]).toEqual([{ name: 'author', content: 'a' }]);
	});

	test('full cache hit skips all extraction and removeImages still honors the option', () => {
		const recorder = makeHost();
		const schemaOrg = { cached: true };
		const metaTags: MetaTagItem[] = [];
		const metadata = makeMetadata();
		recorder.schemaOrgExtracted = true;
		recorder.schemaOrgData = schemaOrg;
		recorder.metaTagsCache = metaTags;
		recorder.metadataCache = metadata;
		const result = resolveCanonicalAttemptPrecontext(bindHost(recorder, true));
		expect(recorder.calls).toEqual(['get-schema', 'get-meta-tags', 'get-metadata', 'should-remove-images', 'remove-images']);
		expect(result.schemaOrgData).toBe(schemaOrg);
		expect(result.pageMetaTags).toBe(metaTags);
		expect(result.metadata).toBe(metadata);
	});

	test('partial caches resolve only the missing extraction', () => {
		const recorder = makeHost();
		recorder.schemaOrgExtracted = true;
		recorder.schemaOrgData = { cached: true };
		const result = resolveCanonicalAttemptPrecontext(bindHost(recorder));
		expect(recorder.calls).toEqual([
			'get-schema',
			'get-meta-tags',
			'collect-meta-tags',
			'cache-meta-tags',
			'get-metadata',
			'extract-metadata',
			'cache-metadata',
			'should-remove-images'
		]);
		expect(result.schemaOrgData).toEqual({ cached: true });
		expect(recorder.metadataInputs?.[0]).toEqual({ cached: true });
	});

	test('metadata extraction runs only after schema.org and meta tags are resolved', () => {
		const recorder = makeHost();
		const calls: string[] = [];
		const host = bindHost(recorder);
		const originalExtract = host.extractMetadata;
		host.extractMetadata = (schemaOrgData, pageMetaTags) => {
			// At metadata-extraction time both other caches are already
			// populated (historical ordering guarantee).
			expect(recorder.schemaOrgExtracted).toBe(true);
			expect(recorder.metaTagsCache).toBeDefined();
			calls.push('metadata');
			return originalExtract(schemaOrgData, pageMetaTags);
		};
		resolveCanonicalAttemptPrecontext(host);
		expect(calls).toEqual(['metadata']);
	});

	test('fail-closed: helper stays session-free, delegation wired, no aliases', () => {
		const helperSource = readFileSync(
			new URL('../../src/application/canonical-attempt-precontext.ts', import.meta.url),
			'utf8'
		);
		expect(helperSource).not.toMatch(/extraction-session/);
		expect(helperSource).not.toContain("from './meta-tags'");
		expect(helperSource).not.toContain("from '../metadata'");
		expect(helperSource).not.toContain('export class');
		expect(helperSource).not.toMatch(/compat|alias/i);

		const sessionSource = readFileSync(
			new URL('../../src/application/extraction-session.ts', import.meta.url),
			'utf8'
		);
		// The attempt body delegates to the owner helper; pre-context remains
		// reachable only through the helper's explicit host bindings.
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		const attemptSource = readFileSync(
			new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url),
			'utf8'
		);
		expect(attemptSource).toContain('resolveCanonicalAttemptPrecontext');
		expect(sessionSource).not.toMatch(/if \(!this\._metaTags\)/);
		expect(sessionSource).not.toMatch(/if \(!this\._metadata\)/);
		expect(sessionSource).not.toMatch(/if \(options\.removeImages\)/);
		// The application helper owns the working-document host bindings.
		expect(attemptSource).toContain('collectMetaTags(host.getWorkingDocument())');
		expect(attemptSource).toContain('MetadataExtractor.extract(');
		expect(attemptSource).toContain('removeImages(host.getWorkingDocument())');
	});
});
