import { describe, expect, test } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';

describe('public metadata preservation', () => {
	test('retains language and the upgraded cover after removing its inline duplicate', async () => {
		const result = await read(`<html lang="en"><head><title>Article title</title>
			<meta name="description" content="Article description">
			<meta name="author" content="Article author">
			<meta property="article:published_time" content="2026-11-25T00:00:00Z">
			<meta property="og:site_name" content="Article site">
			<meta property="og:image" content="https://example.test/cover.jpg">
			</head><body><article><p>${'The article has sufficient prose, and its cover metadata must survive extraction. '.repeat(12)}</p>
			<img src="https://example.test/cover.jpg" width="1200" height="800" srcset="https://example.test/cover.jpg?w=2400 2400w" alt="Cover">
			</article></body></html>`, {
			url: 'https://example.test/article',
			rules: [{ id: 'article', match: { requiredSelectors: ['article'] }, content: ['article'] }],
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const claims = Object.fromEntries(result.profile.metadata.claims.map(claim => [claim.key, claim.value]));
		expect(claims).toMatchObject({
			title: 'Article title', description: 'Article description', author: 'Article author',
			published: '2026-11-25T00:00:00Z', site: 'Article site', language: 'en',
			image: 'https://example.test/cover.jpg?w=2400',
		});
		expect(exportDocument(result.profile, { format: 'html' })).toMatchObject({ output: expect.not.stringContaining('<img') });
	});
});
