import { describe, expect, test } from 'vitest';
import {
	createSourceDocument,
	MAX_SOURCE_PROVENANCE_ENTRIES,
	serializeSourceDocumentSummary,
	isOwnedSourceDocument,
	type SourceDomDocument
} from '../../src/sources/contracts';
import { createCanonicalProvenanceEntry } from '../../src/diagnostics/provenance';
import type { ProvenanceEntry } from '../../src/diagnostics/provenance';

function expectDeeplyFrozen(value: unknown): void {
	expect(Object.isFrozen(value)).toBe(true);
	if (Array.isArray(value)) {
		for (const item of value) expectDeeplyFrozen(item);
		return;
	}
	if (typeof value === 'object' && value !== null) {
		for (const child of Object.values(value)) expectDeeplyFrozen(child);
	}
}

function documentPort(url = 'https://example.test/article'): SourceDomDocument {
	return { URL: url };
}

function provenanceEntry(): ProvenanceEntry {
	const result = createCanonicalProvenanceEntry({
		source: 'dom',
		stage: 'find',
		status: 'exact',
		selector: 'article'
	});
	if (!result.ok) throw new Error(`fixture provenance failed: ${result.error.reason}`);
	return result.value;
}

describe('RFC-4101 Story A SourceDocument contract', () => {
	test('constructs complete DOM source with frozen metadata and exclusive ownership', () => {
		const document = documentPort();
		const result = createSourceDocument({
			document,
			kind: 'dom',
			effectiveUrl: document.URL,
			completeness: 'complete',
			provenance: [provenanceEntry()]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.source).toEqual({
			kind: 'dom',
			effectiveUrl: document.URL,
			urlSource: 'document'
		});
		expect(result.value.missingReasons).toEqual([]);
		expect(result.value.provenance).toHaveLength(1);
		expectDeeplyFrozen(result.value.source);
		expectDeeplyFrozen(result.value.missingReasons);
		expectDeeplyFrozen(result.value.provenance);
		expect(Object.isFrozen(result.value.document)).toBe(false);
		expect(isOwnedSourceDocument(document)).toBe(true);
	});

	test('accepts partial and unknown completeness only with checkable reasons', () => {
		const partial = createSourceDocument({
			document: documentPort(),
			kind: 'api',
			effectiveUrl: 'https://api.example.test/article',
			urlSource: 'explicit',
			completeness: 'partial',
			missingReasons: ['incomplete-data', 'network-error']
		});
		expect(partial.ok).toBe(true);

		const unknown = createSourceDocument({
			document: documentPort(),
			kind: 'extractor',
			effectiveUrl: '',
			urlSource: 'none',
			completeness: 'unknown'
		});
		expect(unknown.ok).toBe(true);
	});

	test('rejects invalid enums, URLs, and completeness/reason combinations', () => {
		const malformed = [
			{ document: documentPort(), kind: 'other', effectiveUrl: '', completeness: 'complete' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: 'relative/path', completeness: 'complete' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', urlSource: 'guess', completeness: 'complete' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'partial' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'complete', missingReasons: ['unavailable'] },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'unknown', missingReasons: ['not-a-reason'] },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'complete', missingReasons: 'network-error' }
		];
		for (const input of malformed) {
			const result = createSourceDocument(input);
			expect(result.ok).toBe(false);
		}
	});

	test('rejects Markdown/Profile impostors and undeclared payload fields', () => {
		const malformed: unknown[] = [
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'complete', markdown: '# secret' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'complete', profile: { kind: 'document' } },
			{ document: '## markdown', kind: 'dom', effectiveUrl: '', completeness: 'complete' },
			{ document: { kind: 'profile', URL: 'https://example.test' }, kind: 'dom', effectiveUrl: '', completeness: 'complete' },
			{ document: documentPort(), kind: 'dom', effectiveUrl: '', completeness: 'complete', extra: true }
		];
		for (const input of malformed) {
			const result = createSourceDocument(input);
			expect(result.ok).toBe(false);
			expect(result.ok ? undefined : result.error.code).toMatch(
				/^(impostor-content|undeclared-field)$/
			);
		}
	});

	test('enforces canonical provenance and entry budgets', () => {
		const invalidProvenance = createSourceDocument({
			document: documentPort(),
			kind: 'dom',
			effectiveUrl: '',
			completeness: 'complete',
			provenance: [{ source: 'dom', stage: 'find', status: 'exact', id: 'not-a-valid-id' }]
		});
		expect(invalidProvenance.ok).toBe(false);

		const tooMany = createSourceDocument({
			document: documentPort(),
			kind: 'dom',
			effectiveUrl: '',
			completeness: 'complete',
			provenance: Array.from({ length: MAX_SOURCE_PROVENANCE_ENTRIES + 1 }, () => provenanceEntry())
		});
		expect(tooMany).toMatchObject({ ok: false, error: { code: 'too-many-provenance' } });
	});

	test('rejects shared document ownership without claiming invalid documents', () => {
		const document = documentPort();
		const first = createSourceDocument({
			document,
			kind: 'dom',
			effectiveUrl: document.URL,
			completeness: 'complete'
		});
		expect(first.ok).toBe(true);
		const second = createSourceDocument({
			document,
			kind: 'extractor',
			effectiveUrl: document.URL,
			completeness: 'complete'
		});
		expect(second).toMatchObject({ ok: false, error: { code: 'shared-ownership' } });

		const invalid = documentPort();
		const rejected = createSourceDocument({
			document: invalid,
			kind: 'dom',
			effectiveUrl: 'not-absolute',
			completeness: 'complete'
		});
		expect(rejected.ok).toBe(false);
		expect(isOwnedSourceDocument(invalid)).toBe(false);
	});

	test('serializes a stable summary without serializing the owned document body', () => {
		const document = documentPort('https://example.test/source');
		const result = createSourceDocument({
			document,
			kind: 'extractor',
			effectiveUrl: 'https://example.test/canonical',
			urlSource: 'explicit',
			adapterId: 'legacy-extractor',
			completeness: 'partial',
			missingReasons: ['incomplete-data'],
			provenance: [provenanceEntry()]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(serializeSourceDocumentSummary(result.value)).toBe(
			'{"kind":"source-document","sourceKind":"extractor","effectiveUrl":"https://example.test/canonical","urlSource":"explicit","adapterId":"legacy-extractor","completeness":"partial","missingReasons":["incomplete-data"],"provenanceIds":["' + result.value.provenance[0]?.id + '"],"documentUrl":"https://example.test/source"}'
		);
		expect(serializeSourceDocumentSummary(result.value)).not.toContain('document.body');
	});

	test('handles malformed unknown input without throwing', () => {
		for (const input of [null, undefined, 42, [], { document: null }]) {
			expect(() => createSourceDocument(input)).not.toThrow();
			expect(createSourceDocument(input).ok).toBe(false);
		}
	});
});
