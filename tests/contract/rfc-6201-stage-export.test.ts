/** RFC-6201 Story B/C: stage export no longer carries DefuddleResponse. */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	isCanonicalStageExport,
	 type CanonicalStageExport,
} from '../../src/application/contracts/canonical-extraction';

describe('RFC-6201 canonical stage export boundary', () => {
	test('stage ports have no legacy response type or format dependency', () => {
		const source = readFileSync(new URL('../../src/stages/ports.ts', import.meta.url), 'utf8');
		expect(source).not.toMatch(/import[^\n]*DefuddleResponse/);
		expect(source).not.toContain('defuddle-response');
	});

	test('accepts canonical stage payload and rejects legacy-shaped extensions', () => {
		const canonical: CanonicalStageExport = {
			contentHtml: '<article><p>content</p></article>',
			metadata: {
				title: 'Title',
				description: '',
				author: '',
				published: '',
				site: 'Example',
			},
			observability: { wordCount: 1, parseMs: 2 },
		};
		expect(isCanonicalStageExport(canonical)).toBe(true);
		expect(isCanonicalStageExport({ ...canonical, content: canonical.contentHtml })).toBe(false);
		expect(isCanonicalStageExport({ ...canonical, wordCount: 1 })).toBe(false);
		expect(isCanonicalStageExport({ ...canonical, observability: { wordCount: 1, parseMs: 2, debug: {} } })).toBe(false);
		expect(isCanonicalStageExport({ ...canonical, variables: { transcript: 42 } })).toBe(false);
		expect(isCanonicalStageExport({ ...canonical, observability: { wordCount: 1, parseMs: 2, profile: { export: 'fast' } } })).toBe(false);
		expect(isCanonicalStageExport({ ...canonical, observability: { wordCount: 1, parseMs: 2, removals: [{ step: 'filter', text: 1, path: '/html' }] } })).toBe(false);
	});
});
