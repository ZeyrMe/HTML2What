import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { basename } from 'path';
import { Defuddle } from '../helpers/legacy-facade';
import { fingerprintDocument, getFixtures, parseDocument } from '../helpers';

describe('RFC-2102 Story C live DOM immutability', () => {
	const fixtures = getFixtures().slice(0, 3);

	test.each(fixtures.map(fixture => [fixture.name, fixture.path] as const))(
		'preserves the source fingerprint for representative fixture %s',
		(_name, path) => {
			const html = readFileSync(path, 'utf8');
			const url = `https://${basename(path, '.html').replace(/^[a-z]+--/, '').replace(/:/g, '/')}`;
			const doc = parseDocument(html, url);
			const before = fingerprintDocument(doc);

			new Defuddle(doc, { removeImages: true }).parse();

			expect(fingerprintDocument(doc)).toEqual(before);
		}
	);
});
