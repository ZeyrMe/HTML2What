/**
 * RFC-6201 Story B (restricted sub-step): canonical extraction contract.
 *
 * Covers the new DOM-free `CanonicalExtractionResult` boundary:
 * - the canonical success payload carries no legacy `DefuddleResponse`
 *   fields;
 * - the one-time legacy-to-canonical projection at
 *   `extractCanonicalAsync` maps content/metadata stably;
 * - the hard-fork `read` still succeeds and consumes the canonical fields.
 */

import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { read } from '../../src/hard-fork/node';
import { createApplicationExtraction } from '../../src/application/extract';
import {
	isCanonicalExtractionResult,
	CANONICAL_EXTRACTION_FAILURE_CODES,
} from '../../src/application/contracts/canonical-extraction';

const html = `<!doctype html>
<html>
<head>
<title>Canonical Article</title>
<meta name="description" content="A stable description." />
<meta name="author" content="Jane Doe" />
<meta property="article:published_time" content="2026-01-02T03:04:05Z" />
<meta property="og:site_name" content="ExampleSite" />
</head>
<body>
<article>
<h1>Canonical Article</h1>
<p>First paragraph body.</p>
<p>Second paragraph body.</p>
</article>
</body>
</html>`;
const url = 'https://example.test/canonical';

/** Extract through the canonical application boundary (fresh parse each run). */
async function extractCanonical() {
	const document = parseDocument(html, url);
	return createApplicationExtraction({
		document,
		url,
		options: { url },
	}).extractCanonicalAsync();
}

describe('RFC-6201 Story B: canonical extraction contract', () => {
	test('canonical success result carries no legacy response fields', async () => {
		const result = await extractCanonical();
		expect(isCanonicalExtractionResult(result)).toBe(true);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;

		const legacyKeys = [
			'content',
			'contentMarkdown',
			'wordCount',
			'domain',
			'favicon',
			'image',
			'language',
			'parseTime',
			'schemaOrgData',
			'metaTags',
			'debug',
			'profile',
			// legacy top-level metadata keys must not leak to the top level
			'title',
			'description',
			'author',
			'published',
			'site',
		];
		for (const key of legacyKeys) {
			expect(key in result, `legacy key '${key}' must not appear`).toBe(false);
		}

		expect(typeof result.contentHtml).toBe('string');
		expect(result.contentHtml.length).toBeGreaterThan(0);
		expect(Object.keys(result.metadata).sort()).toEqual([
			'author',
			'description',
			'published',
			'site',
			'title',
		]);
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.metadata)).toBe(true);

		// closed failure-code set is intact and distinct from the payload
		expect(CANONICAL_EXTRACTION_FAILURE_CODES).toEqual(['aborted', 'invalid-result']);
		expect(isCanonicalExtractionResult({ ...result, content: result.contentHtml })).toBe(false);
		expect(isCanonicalExtractionResult({ ...result, metadata: { ...result.metadata, legacy: 'nope' } })).toBe(false);
		expect(isCanonicalExtractionResult({ status: 'failure', code: 'unknown', message: 'nope' })).toBe(false);
	});

	test('legacy-to-canonical projection maps content and metadata stably', async () => {
		const legacyDoc = parseDocument(html, url);
		const legacy = await createApplicationExtraction({
			document: legacyDoc,
			url,
			options: { url },
		}).extractAsync();

		const canonical = await extractCanonical();
		expect(canonical.status).toBe('success');
		if (canonical.status !== 'success') return;

		// contentHtml is exactly the legacy content payload
		expect(canonical.contentHtml).toBe(legacy.content);
		// metadata is exactly the legacy metadata fields, re-shaped
		expect(canonical.metadata).toEqual({
			title: legacy.title,
			description: legacy.description,
			author: legacy.author,
			published: legacy.published,
			site: legacy.site,
		});
		// stable concrete values for the fixture metadata
		expect(canonical.metadata.title).toBe('Canonical Article');
		expect(canonical.metadata.description).toBe('A stable description.');
		expect(canonical.metadata.author).toBe('Jane Doe');
		expect(canonical.metadata.published).toBe('2026-01-02T03:04:05Z');
		expect(canonical.metadata.site).toBe('ExampleSite');
		// optional fields mirror the legacy result
		if (legacy.extractorType !== undefined) {
			expect(canonical.extractorType).toBe(legacy.extractorType);
		}
		// timing mirrors the legacy parseTime of the same run; parseTime is
		// wall-clock, so assert shape rather than equality across two runs
		expect(typeof canonical.timing?.parseMs).toBe('number');
		expect(canonical.timing?.parseMs).toBeGreaterThanOrEqual(0);
	});

	test('hard-fork read still succeeds and consumes the canonical fields', async () => {
		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(Object.isFrozen(result)).toBe(true);

		const canonical = await extractCanonical();
		expect(canonical.status).toBe('success');
		if (canonical.status !== 'success') return;

		// the profile metadata claims carry exactly the canonical metadata
		for (const key of ['title', 'description', 'author', 'published', 'site'] as const) {
			const claim = result.profile.metadata.claims.find((c) => c.key === key);
			expect(claim?.value, `claim '${key}'`).toBe(canonical.metadata[key]);
		}
		// content survived into the profile (non-empty document tree)
		expect(result.profile.content.kind).toBe('document');
		if (result.profile.content.kind === 'document') {
			expect(result.profile.content.children.length).toBeGreaterThan(0);
		}
	});
});
