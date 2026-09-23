import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	createProvenanceStore,
	recordDomSourceEvidence,
	recordExtractorFallbackEvidence,
	recordHandlerInvocation
} from '../../src/diagnostics/provenance-recorders';
import { validateDocumentProfile } from '../../src/profile/validation/validator';
import { createParagraphNode, type ProfileNode } from '../../src/profile/nodes';
import {
	canonicalizeProfile,
	type UnknownNodeContext
} from '../../src/stages/normalize/profile-canonicalizer';
import type {
	CanonicalDomNode,
	DomCanonicalizerAdapter
} from '../../src/stages/normalize/dom-adapter';

function text(value: string): CanonicalDomNode {
	return Object.freeze({
		kind: 'text' as const,
		tagName: undefined,
		text: value,
		childNodes: Object.freeze([]),
		location: undefined
	});
}

function element(
	tagName: string,
	childNodes: readonly CanonicalDomNode[] = [],
	semantics?: CanonicalDomNode['semantics']
): CanonicalDomNode {
	return Object.freeze({
		kind: 'element' as const,
		tagName,
		text: undefined,
		...(semantics === undefined ? {} : { semantics }),
		childNodes: Object.freeze([...childNodes]),
		location: undefined
	});
}

const adapter: DomCanonicalizerAdapter<CanonicalDomNode> = {
	adapt: (node) => node
};

function handler(context: UnknownNodeContext): ProfileNode {
	return createParagraphNode(
		context.mintNodeId(),
		context.canonicalizeInline(context.node.childNodes)
	);
}

function fixtureRoot(): CanonicalDomNode {
	return element('article', [
		element('h1', [text('Title')], { role: 'heading', level: 1 }),
		element('x-recovered', [text('Recovered')])
	]);
}

describe('RFC-3302 Story C provenance flow', () => {
	test('records DOM, extractor/API fallback, and handler evidence with stable refs', () => {
		const store = createProvenanceStore();
		const domId = recordDomSourceEvidence(store, {
			selector: 'article h1',
			evidence: [{ kind: 'text', summary: 'Title' }]
		});
		const primaryId = recordExtractorFallbackEvidence(store, {
			sourceKind: 'extractor',
			extractorId: 'article-extractor',
			fallback: false,
			evidence: [{ kind: 'metadata', summary: 'primary extractor' }]
		});
		const fallbackId = recordExtractorFallbackEvidence(store, {
			sourceKind: 'api',
			extractorId: 'article-api',
			fallback: true,
			evidence: [{ kind: 'api-field', summary: 'API title' }]
		});
		const handlerId = recordHandlerInvocation(store, {
			handlerId: 'unknown-node-handler',
			tagName: 'x-recovered',
			outputSummary: 'paragraph reconstruction'
		});

		expect(new Set([domId, primaryId, fallbackId, handlerId]).size).toBe(4);
		expect(store.snapshot()).toEqual(expect.arrayContaining([
			expect.objectContaining({ id: domId, source: 'dom', status: 'exact' }),
			expect.objectContaining({ id: primaryId, source: 'extractor', status: 'reconstructed' }),
			expect.objectContaining({ id: fallbackId, source: 'api', status: 'reconstructed', evidence: expect.arrayContaining([
				expect.objectContaining({ summary: 'fallback=true' })
			]) }),
			expect.objectContaining({ id: handlerId, source: 'rule', status: 'reconstructed', handlerId: 'unknown-node-handler' })
		]));
	});

	test('wires full provenance to adopted Profile nodes and validates registry references', () => {
		const store = createProvenanceStore();
		const result = canonicalizeProfile(fixtureRoot(), adapter, {
			onUnknownNode: handler,
			provenance: {
				store,
				adoptedSource: {
					kind: 'api',
					sourceId: 'article-api',
					selector: 'article',
					summary: 'https://user:secret@example.test/article?token=private',
					fallback: true
				}
			}
		});

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		expect(result.provenance.length).toBeGreaterThanOrEqual(3);
		expect(result.provenanceSummary.entries).toBe(result.provenance.length);
		expect(new Set(result.provenance.map((entry) => entry.source))).toEqual(new Set(['api', 'dom', 'rule']));
		expect(result.provenance.some((entry) => entry.evidence?.some((item) => item.summary.includes('[redacted]')))).toBe(true);
		expect(result.provenance.some((entry) => entry.evidence?.some((item) => item.summary === 'fallback=true'))).toBe(true);
		expect(validateDocumentProfile(result.profile)).toEqual([]);

		const root = result.root;
		expect(root.provenanceRefs).toHaveLength(1);
		const heading = root.children.find((node) => node.kind === 'heading');
		const recovered = root.children.find((node) => node.kind === 'paragraph');
		expect(heading?.provenanceRefs).toHaveLength(1);
		expect(recovered?.provenanceRefs).toHaveLength(1);
	});

	test('summary mode keeps only bounded counts and writes no full evidence', () => {
		const store = createProvenanceStore();
		const result = canonicalizeProfile(fixtureRoot(), adapter, {
			onUnknownNode: handler,
			provenance: {
				store,
				mode: 'summary',
				adoptedSource: { kind: 'extractor', sourceId: 'article-extractor', fallback: true }
			}
		});

		expect(store.size()).toBe(0);
		expect(result.provenance).toEqual([]);
		expect(result.profile.provenance).toEqual([]);
		expect(result.provenanceSummary).toMatchObject({
			entries: 3,
			bySource: { dom: 1, extractor: 1, rule: 1 },
			reconstructed: 2
		});
		expect(JSON.stringify(result.profile)).not.toContain('fallback=true');
		expect(validateDocumentProfile(result.profile)).toEqual([]);
	});

	test('built-in exporter registry remains independent of provenance and source selection', () => {
		// RFC-6101 Story C: the legacy exporter module is deleted; the
		// registry (and the exporters it wires) must stay free of provenance
		// and source-selection concepts.
		const registry = readFileSync('src/exporters/registry.ts', 'utf8');
		expect(registry).not.toMatch(/provenance|sourceId|extractor/i);
	});
});
