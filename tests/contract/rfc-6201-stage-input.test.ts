/** RFC-6201 Story C: five-stage attempt input carries a canonical metadata view. */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	CANONICAL_STAGE_INPUT_METADATA_FIELDS,
	isCanonicalStageInputMetadata,
} from '../../src/stages/canonical-input';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { projectCanonicalStageToLegacy } from '../../src/application/canonical-projection';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';

const baseMetadata = {
	title: 'Title',
	description: 'Description',
	author: 'Author',
	published: '2026-01-01',
	site: 'Example',
	language: 'en',
	image: 'https://example.test/cover.png',
};

describe('RFC-6201 canonical stage input metadata', () => {
	test('closed field set is frozen to the canonical stage vocabulary', () => {
		expect([...CANONICAL_STAGE_INPUT_METADATA_FIELDS].sort()).toEqual([
			'author',
			'description',
			'image',
			'language',
			'published',
			'site',
			'title',
		]);
	});

	test('guard accepts the canonical view and fails closed on drift', () => {
		expect(isCanonicalStageInputMetadata(baseMetadata)).toBe(true);
		// Legacy metadata fields are rejected (fail-closed closed set).
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, domain: 'example.test' })).toBe(false);
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, favicon: '' })).toBe(false);
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, wordCount: 0 })).toBe(false);
		// Missing or mistyped canonical fields are rejected.
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, image: undefined })).toBe(false);
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, title: 42 })).toBe(false);
		expect(isCanonicalStageInputMetadata({ ...baseMetadata, language: undefined })).toBe(false);
		expect(isCanonicalStageInputMetadata(null)).toBe(false);
		expect(isCanonicalStageInputMetadata([baseMetadata])).toBe(false);
	});

	test('stage ports no longer depend on legacy metadata or page meta tags', () => {
		const source = readFileSync(new URL('../../src/stages/ports.ts', import.meta.url), 'utf8');
		expect(source).not.toMatch(/import[^\n]*DefuddleMetadata/);
		expect(source).not.toMatch(/import[^\n]*MetaTagItem/);
		expect(source).not.toContain('pageMetaTags');
		expect(source).not.toContain('buildBodyFallbackResponse');
		// Legacy response assembly stays confined to the facade boundary.
		const sessionSource = readFileSync(
			new URL('../../src/application/extraction-session.ts', import.meta.url),
			'utf8',
		);
		expect(sessionSource).not.toContain('buildBodyFallbackResponse');
		expect(sessionSource).toContain('getLegacyProjectionContext');
	});

	test('cover image upgrade flows through the bridge into the legacy projection', () => {
		const html = `<!doctype html><html><head>
			<meta property="og:image" content="https://example.test/cover.png">
			<title>Cover upgrade</title>
			</head><body>
			<article><h1>Cover upgrade</h1>
			<p>Intro text with a few words here.</p>
			<img src="https://example.test/cover.png" srcset="https://example.test/cover@2x.png 1200w" alt="">
			<p>More body text.</p></article>
			</body></html>`;
		const legacySession = new ExtractionSession(parseDocument(html, 'https://example.test/cover'), {
			url: 'https://example.test/cover',
			useAsync: false,
		});
		legacySession.begin();
		// RFC-6201 Story D: the session attempt is canonical-only; the retained
		// facade projects at the application boundary. Use the cover-image
		// bridge through the canonical attempt and check the facade projection.
		const legacyStage = legacySession.runAttemptCanonical();
		const legacy = projectCanonicalStageToLegacy(
			legacyStage,
			legacySession.getLegacyProjectionContext(),
		);
		expect(legacy.image).toBe('https://example.test/cover@2x.png');

		const canonicalSession = new ExtractionSession(parseDocument(html, 'https://example.test/cover'), {
			url: 'https://example.test/cover',
			useAsync: false,
		});
		canonicalSession.begin();
		const canonical = canonicalSession.runAttemptCanonical();
		expect(isCanonicalStageExport(canonical)).toBe(true);
		// The cover duplicate is removed from content; only the upgraded URL remains in metadata.
		expect(canonical.contentHtml).not.toContain('cover.png');
	});

	test('five-stage behavior is unchanged: metadata and fallback still work', () => {
		const session = new ExtractionSession(
			parseDocument('<html><body><p>Just a body without main content markers.</p></body></html>', 'https://example.test/fallback'),
			{ url: 'https://example.test/fallback', useAsync: false },
		);
		session.begin();
		const result = session.runAttemptCanonical();
		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.metadata.title).toBeTypeOf('string');
		expect(result.observability.wordCount).toBeGreaterThan(0);
	});
});
