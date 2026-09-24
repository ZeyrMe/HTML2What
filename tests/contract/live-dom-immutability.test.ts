import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { basename } from 'path';
import { readDocument } from '../../src/hard-fork/read';
import { fingerprintDocument, getFixtures, parseDocument } from '../helpers';

// RFC-6201 Story D batch 4: the immutability guarantee is exercised through
// the canonical hard-fork `read` (Document input). The engine adopts the
// document into an exclusively-owned SourceDocument and must still never
// mutate the caller's live DOM.
describe('RFC-2102 Story C live DOM immutability', () => {
	const fixtures = getFixtures().slice(0, 3);

	test.each(fixtures.map(fixture => [fixture.name, fixture.path] as const))(
		'preserves the source fingerprint for representative fixture %s',
		async (_name, path) => {
			const html = readFileSync(path, 'utf8');
			const url = `https://${basename(path, '.html').replace(/^[a-z]+--/, '').replace(/:/g, '/')}`;
			const doc = parseDocument(html, url);
			const before = fingerprintDocument(doc);

			const result = await readDocument(doc, { url });

			expect(result.status).toBe('success');
			expect(fingerprintDocument(doc)).toEqual(before);
		}
	);
});
