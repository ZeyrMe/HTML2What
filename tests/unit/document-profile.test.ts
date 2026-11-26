import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	createDocumentProfile,
	serializeDocumentProfile,
	type MetadataClaim,
	PROFILE_SCHEMA_VERSION
} from '../../src/profile/document';
import { createNodeId, createTextNode, withNodeProvenanceRefs } from '../../src/profile/nodes';
import { createProvenanceStore } from '../../src/diagnostics/provenance';
import { createFootnoteId } from '../../src/profile/references';
import type { FootnoteDefinition } from '../../src/profile/references';
import type { ProfileNode } from '../../src/profile/nodes';

function content() {
	const result = createNodeId('n1');
	if (!result.ok) throw new Error(result.error.message);
	return createTextNode(result.id, 'content');
}

describe('RFC-3102 Story A document profile', () => {
	test('freezes claims and preserves null versus empty metadata values', () => {
		const claims: MetadataClaim[] = [
			{ key: 'title', value: '', source: 'document.title', confidence: 1 },
			{ key: 'title', value: null, source: 'og:title', confidence: 0.5 },
			{ key: 'author', value: 'Ada', source: 'json-ld', confidence: 0.9 }
		];
		const profile = createDocumentProfile({ claims }, content());
		claims[0] = { key: 'title', value: 'mutated', source: 'test', confidence: 0 };

		expect(Object.isFrozen(profile)).toBe(true);
		expect(profile.schemaVersion).toBe(PROFILE_SCHEMA_VERSION);
		expect(Object.isFrozen(profile.schemaVersion)).toBe(true);
		expect(Object.isFrozen(profile.metadata)).toBe(true);
		expect(Object.isFrozen(profile.metadata.claims)).toBe(true);
		for (const claim of profile.metadata.claims) expect(Object.isFrozen(claim)).toBe(true);
		expect(profile.metadata.claims.map((claim) => claim.value)).toEqual(['Ada', '', null]);
	});

	test('serializes claims in deterministic order regardless of input order', () => {
		const first = createDocumentProfile(
			{
				claims: [
					{ key: 'site', value: 'Example', source: 'meta', confidence: 0.8 },
					{ key: 'title', value: 'Title', source: 'title', confidence: 1 },
					{ key: 'author', value: 'Ada', source: 'json-ld', confidence: 0.9 }
				]
			},
			content()
		);
		const second = createDocumentProfile(
			{
				claims: [
					{ key: 'author', value: 'Ada', source: 'json-ld', confidence: 0.9 },
					{ key: 'site', value: 'Example', source: 'meta', confidence: 0.8 },
					{ key: 'title', value: 'Title', source: 'title', confidence: 1 }
				]
			},
			content()
		);

		expect(serializeDocumentProfile(first)).toBe(serializeDocumentProfile(second));
		expect(JSON.parse(serializeDocumentProfile(first))).toEqual({
			schemaVersion: { major: 1, minor: 2 },
			metadata: {
				claims: [
					{ key: 'author', value: 'Ada', source: 'json-ld', confidence: 0.9 },
					{ key: 'site', value: 'Example', source: 'meta', confidence: 0.8 },
					{ key: 'title', value: 'Title', source: 'title', confidence: 1 }
				]
			},
			content: { kind: 'text', id: 'n1', value: 'content' },
			resources: [],
			diagnostics: [],
			provenance: []
		});
	});

	test('keeps the profile module DOM-free and dictionary-free', () => {
		const source = readFileSync('src/profile/document.ts', 'utf8');
		expect(source).not.toMatch(/^\s*import\s+(?!type)/m);
		expect(source).not.toMatch(/from\s+['"][^'"]*dom[^'"]*['"]/i);
		expect(source).not.toContain('[key: string]');
	});

	test('freezes multi-source claim refs and the top-level provenance registry', () => {
		const store = createProvenanceStore();
		const first = store.record({ source: 'dom', stage: 'find', status: 'exact', evidence: [{ kind: 'text', summary: 'DOM title' }] });
		const second = store.record({ source: 'api', stage: 'recover', status: 'reconstructed', evidence: [{ kind: 'api-field', summary: 'API title' }] });
		if (!first.ok || !second.ok) throw new Error('expected provenance records');
		const refs = [first.id, second.id];
		const claim: MetadataClaim = { key: 'title', value: 'Merged title', source: 'merged', provenanceRefs: refs };
		const node = withNodeProvenanceRefs(content(), refs);
		const registry = store.snapshot();
		const profile = createDocumentProfile({ claims: [claim] }, node, registry);

		refs.push('prov1_0000000000000000');
		expect(profile.metadata.claims[0]?.provenanceRefs).toEqual([first.id, second.id]);
		expect(Object.isFrozen(profile.metadata.claims[0]?.provenanceRefs)).toBe(true);
		expect(Object.isFrozen(profile.provenance)).toBe(true);
		expect(profile.provenance).toEqual(registry);
		expect(Object.isFrozen(profile.provenance[0])).toBe(true);
		expect(Object.isFrozen(profile.provenance[0]?.evidence)).toBe(true);
		expect(Object.isFrozen(profile.provenance[0]?.evidence?.[0])).toBe(true);
		expect(Object.isFrozen(profile.content.provenanceRefs)).toBe(true);
		expect(profile.content.provenanceRefs).toEqual([first.id, second.id]);

		const serialized = JSON.parse(serializeDocumentProfile(profile));
		expect(serialized.metadata.claims[0]).toEqual({
			key: 'title',
			value: 'Merged title',
			source: 'merged',
			provenanceRefs: [first.id, second.id]
		});
		expect(serialized.provenance).toHaveLength(2);
		expect(serialized.metadata.claims[0]).not.toHaveProperty('evidence');
	});

	test('keeps legacy confidence claims and profiles without provenance compatible', () => {
		const profile = createDocumentProfile({
			claims: [{ key: 'title', value: 'Legacy', source: 'title', confidence: 1 }]
		}, content());

		expect(profile.provenance).toEqual([]);
		expect(JSON.parse(serializeDocumentProfile(profile)).metadata.claims[0]).toEqual({
			key: 'title', value: 'Legacy', source: 'title', confidence: 1
		});
	});

	test('copies and deeply freezes caller-owned content and footnote trees', () => {
		const rootId = createNodeId('n1');
		const textId = createNodeId('n2');
		const footnoteTextId = createNodeId('n3');
		const footnoteId = createFootnoteId('fn1');
		if (!rootId.ok || !textId.ok || !footnoteTextId.ok || !footnoteId.ok) throw new Error('test ids must be valid');
		const mutableText = { kind: 'text' as const, id: textId.id, value: 'before' };
		const mutableContent: ProfileNode = {
			kind: 'document',
			id: rootId.id,
			children: [mutableText]
		};
		const mutableFootnoteText = { kind: 'text' as const, id: footnoteTextId.id, value: 'note before' };
		const mutableFootnote: FootnoteDefinition = {
			id: footnoteId.id,
			label: '1',
			content: [mutableFootnoteText]
		};

		const profile = createDocumentProfile(
			{ claims: [] },
			mutableContent,
			undefined,
			[mutableFootnote]
		);

		mutableText.value = 'after';
		mutableFootnoteText.value = 'note after';

		expect(profile.content.kind).toBe('document');
		if (profile.content.kind !== 'document') return;
		expect(profile.content.children[0]).toMatchObject({ value: 'before' });
		expect(profile.footnotes?.[0]?.content[0]).toMatchObject({ value: 'note before' });
		expect(Object.isFrozen(profile.content)).toBe(true);
		expect(Object.isFrozen(profile.content.children)).toBe(true);
		expect(Object.isFrozen(profile.content.children[0])).toBe(true);
		expect(Object.isFrozen(profile.footnotes)).toBe(true);
		expect(Object.isFrozen(profile.footnotes?.[0])).toBe(true);
		expect(Object.isFrozen(profile.footnotes?.[0]?.content)).toBe(true);
		expect(Object.isFrozen(profile.footnotes?.[0]?.content[0])).toBe(true);
	});
});
