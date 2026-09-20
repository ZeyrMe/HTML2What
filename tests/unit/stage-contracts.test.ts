import { describe, expect, test } from 'vitest';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';

interface FakeElement {
	readonly tagName: string;
}

const source = Object.freeze({ id: 'source-1', kind: 'dom' as const });
const element: FakeElement = Object.freeze({ tagName: 'ARTICLE' });

describe('RFC-2201 Story A stage contracts', () => {
	test('creates immutable envelopes with distinct stage discriminants', () => {
		const located = createLocatedContent({
			root: element,
			titleRoot: element,
			relatedRoots: Object.freeze([]),
			confidence: 0.9,
			evidence: Object.freeze(['content-selector'])
		}, source);
		const recovered = createRecoveredContent({ root: element, changes: Object.freeze([]) }, located);
		const filtered = createFilteredContent({ root: element, removedCount: 2 }, recovered);
		const normalized = createNormalizedContent({ root: element, html: '<article></article>' }, filtered);
		const exported = createExportedOutput({ format: 'html', value: '<article></article>' }, normalized);

		expect(located.stage).toBe('find');
		expect(recovered.stage).toBe('recover');
		expect(filtered.stage).toBe('filter');
		expect(normalized.stage).toBe('normalize');
		expect(exported.stage).toBe('export');
		expect(Object.isFrozen(located)).toBe(true);
		expect(Object.isFrozen(located.payload)).toBe(true);
		expect(Object.isFrozen(located.source)).toBe(true);
		expect(Object.isFrozen(located.diagnostics)).toBe(true);
	});

});
