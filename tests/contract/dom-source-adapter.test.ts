import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createCanonicalProvenanceEntry } from '../../src/diagnostics/provenance';
import type { ProvenanceEntry } from '../../src/diagnostics/provenance';
import {
	DOM_SOURCE_ADAPTER_ID,
	createDomSourceDocument
} from '../../src/sources/dom-adapter';
import { isOwnedSourceDocument } from '../../src/sources/contracts';
import { parseDocument } from '../helpers';

function inheritedProvenance(): ProvenanceEntry {
	const result = createCanonicalProvenanceEntry({
		source: 'rule',
		stage: 'find',
		status: 'reconstructed',
		ruleId: 'fixture.rule'
	});
	if (!result.ok) throw new Error(`fixture provenance failed: ${result.error.reason}`);
	return result.value;
}

describe.each(['linkedom', 'jsdom'])('RFC-4101 Story B DOM source adapter (%s)', () => {
	test('wraps the working document, inherits context metadata, and appends adoption provenance', () => {
		const document = parseDocument(
			'<!doctype html><html><body><article><p>source</p></article></body></html>',
			'https://document.example/source'
		);
		const before = document.documentElement.outerHTML;
		const inherited = inheritedProvenance();
		const result = createDomSourceDocument({
			document,
			effectiveUrl: 'https://context.example/canonical',
			urlSource: 'explicit',
			inheritedProvenance: [inherited]
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.document).toBe(document);
		expect(result.value.source).toMatchObject({
			kind: 'dom',
			effectiveUrl: 'https://context.example/canonical',
			urlSource: 'explicit',
			adapterId: DOM_SOURCE_ADAPTER_ID
		});
		expect(result.value.completeness).toBe('unknown');
		expect(result.value.missingReasons).toEqual([]);
		expect(result.value.provenance).toHaveLength(2);
		expect(result.value.provenance[0]?.id).toBe(inherited.id);
		expect(result.value.provenance[1]).toMatchObject({
		kind: 'provenance',
		source: 'dom',
		stage: 'parse',
		status: 'exact',
		handlerId: DOM_SOURCE_ADAPTER_ID
	});
		expect(document.documentElement.outerHTML).toBe(before);
		expect(isOwnedSourceDocument(document)).toBe(true);
	});

	test('supports an unresolved context URL without inventing one', () => {
		const document = parseDocument('<!doctype html><html><body>no url</body></html>', 'https://document.example/source');
		const result = createDomSourceDocument({
			document,
			effectiveUrl: undefined,
			urlSource: 'none'
		});
		expect(result).toMatchObject({
			ok: true,
			value: {
				source: { effectiveUrl: '', urlSource: 'none' },
				completeness: 'unknown',
				missingReasons: []
			}
		});
	});

	test('adopts long source URLs with stable, bounded evidence', () => {
		const url = `https://example.test/${'path'.repeat(150)}`;
		const result = createDomSourceDocument({
			document: parseDocument('<html><body><p>source</p></body></html>', url),
			effectiveUrl: url,
			urlSource: 'explicit'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('expected long URL adoption');
		expect(result.value.source.effectiveUrl).toBe(url);
		expect(result.value.provenance[0]?.evidence?.[0]).toMatchObject({ truncated: true });
	});

	test('rejects URL/source mismatches, malformed inputs, and Markdown payloads', () => {
		const malformed: unknown[] = [
			{ document: parseDocument('<html></html>'), effectiveUrl: 'https://example.test', urlSource: 'none' },
			{ document: parseDocument('<html></html>'), effectiveUrl: undefined, urlSource: 'document' },
			{ document: parseDocument('<html></html>'), effectiveUrl: 'relative/path', urlSource: 'explicit' },
			{ document: parseDocument('<html></html>'), effectiveUrl: 'https://example.test', urlSource: 'explicit', markdown: '# nope' },
			{ document: '## markdown', effectiveUrl: 'https://example.test', urlSource: 'explicit' },
			{ document: { kind: 'profile', URL: 'https://example.test' }, effectiveUrl: 'https://example.test', urlSource: 'explicit' },
			{ document: parseDocument('<html></html>'), effectiveUrl: 'https://example.test', urlSource: 'explicit', inheritedProvenance: [{ source: 'dom' }] }
		];
		for (const input of malformed) {
			const result = createDomSourceDocument(input);
			expect(result.ok).toBe(false);
		}
	});

	test('takes exclusive ownership and does not clone or share a document', () => {
		const document = parseDocument('<!doctype html><html><body><p>mutable</p></body></html>', 'https://example.test');
		const first = createDomSourceDocument({ document, effectiveUrl: 'https://example.test', urlSource: 'document' });
		expect(first.ok).toBe(true);
		const second = createDomSourceDocument({ document, effectiveUrl: 'https://example.test', urlSource: 'document' });
		expect(second).toMatchObject({ ok: false, error: { code: 'shared-ownership' } });
		(document.body as HTMLElement).append('changed');
		expect(document.body.textContent).toContain('changed');
	});

	test('is total for hostile user-shaped input and has no concrete DOM/network dependency', () => {
		const hostile = new Proxy({}, {
			ownKeys: () => {
				throw new Error('hostile keys');
			}
		});
		expect(() => createDomSourceDocument(hostile)).not.toThrow();
		expect(createDomSourceDocument(hostile).ok).toBe(false);

		const source = readFileSync(new URL('../../src/sources/dom-adapter.ts', import.meta.url), 'utf8');
		expect(source).not.toMatch(/from\s+['"](?:linkedom|jsdom)['"]/);
		expect(source).not.toMatch(/\bfetch\s*\(/);
	});
});
