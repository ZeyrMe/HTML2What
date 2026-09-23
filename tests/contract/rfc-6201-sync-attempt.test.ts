/** RFC-6201 Story B: synchronous orchestrator attempts expose canonical output. */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';

describe('RFC-6201 canonical synchronous attempt', () => {
	test('retry policy does not call the legacy attempt API', () => {
		const source = readFileSync(
			fileURLToPath(new URL('../../src/application/extract.ts', import.meta.url)),
			'utf8',
		);
		const sessionSource = readFileSync(
			fileURLToPath(new URL('../../src/application/extraction-session.ts', import.meta.url)),
			'utf8',
		);
		expect(source).not.toMatch(/session\.runAttempt\(/);
		expect(source).toMatch(/session\.runAttemptCanonical\(/);
		expect(sessionSource).toContain('buildSourceExtractorCanonical');
	});

	test('normal orchestrator output bypasses legacy response assembly', () => {
		const session = new ExtractionSession(
			parseDocument('<article><h1>Title</h1><p>Body text.</p></article>', 'https://example.test/sync'),
			{ url: 'https://example.test/sync', useAsync: false },
		);
		session.begin();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toContain('<article>');
		expect('content' in result).toBe(false);
		expect('wordCount' in result).toBe(false);
	});
});
