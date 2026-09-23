/** RFC-6201 Story B: retry policy consumes a closed canonical facts contract. */

import { describe, expect, test } from 'vitest';
import {
	isCanonicalAttemptFacts,
	type CanonicalAttemptFacts,
} from '../../src/application/contracts/extraction';

describe('RFC-6201 canonical attempt facts', () => {
	test('accepts the closed policy fact shape', () => {
		const facts: CanonicalAttemptFacts = {
			contentHtml: '<article>content</article>',
			wordCount: 1,
			schemaOrgData: null,
			metadata: {
				title: 'Title',
				description: '',
				author: '',
				published: '',
				site: 'Example',
			},
		};
		expect(isCanonicalAttemptFacts(facts)).toBe(true);
	});

	test('rejects legacy response fields and malformed facts', () => {
		const facts = {
			contentHtml: '<article>content</article>',
			wordCount: 1,
			schemaOrgData: null,
			metadata: { title: 'Title', description: '', author: '', published: '', site: 'Example' },
		};
		expect(isCanonicalAttemptFacts({ ...facts, content: facts.contentHtml })).toBe(false);
		expect(isCanonicalAttemptFacts({ ...facts, wordCount: Number.NaN })).toBe(false);
		expect(isCanonicalAttemptFacts({ ...facts, metadata: { ...facts.metadata, legacy: 'field' } })).toBe(false);
		expect(isCanonicalAttemptFacts({ ...facts, metadata: { ...facts.metadata, title: 42 } })).toBe(false);
	});
});
