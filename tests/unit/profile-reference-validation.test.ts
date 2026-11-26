import { describe, expect, test } from 'vitest';
import {
	PROFILE_SCHEMA_VERSION,
	validateDocumentProfile,
	validateProfileGlobalInvariants,
	type ProfileGlobalContext
} from '../../src/profile/validation/validator';
import { computeProvenanceId } from '../../src/diagnostics/provenance';

type UnknownRecord = Record<string, unknown>;

function baseProfile(overrides: UnknownRecord = {}): UnknownRecord {
	return {
		schemaVersion: PROFILE_SCHEMA_VERSION,
		metadata: { claims: [] },
		content: {
			kind: 'document',
			id: 'n1',
			children: [
				{
					kind: 'paragraph',
					id: 'n2',
					children: [{ kind: 'text', id: 'n3', value: 'body' }]
				}
			]
		},
		resources: [],
		diagnostics: [],
		provenance: [],
		...overrides
	};
}

function paths(input: unknown, context?: ProfileGlobalContext): readonly string[] {
	return validateProfileGlobalInvariants(input, context).map((entry) => `${entry.code}:${entry.path}`);
}

const validProvenanceId = computeProvenanceId(JSON.stringify({
	kind: 'provenance', source: 'dom', stage: 'find', status: 'exact', ruleId: '', handlerId: '', selector: '', location: '', evidence: ''
}));

describe('RFC-3103 Story B profile reference validation', () => {
	test('detects duplicate node IDs across the content tree', () => {
		const profile = baseProfile({
			content: {
				kind: 'document',
				id: 'n1',
				children: [
					{ kind: 'paragraph', id: 'n2', children: [] },
					{ kind: 'paragraph', id: 'n2', children: [] }
				]
			}
		});

		expect(paths(profile)).toEqual(['duplicate-node-id:/content/children/1/id']);
		expect(paths(profile)).toEqual(paths(profile));
		expect(paths(profile)).toEqual(paths(profile));
		expect(validateDocumentProfile(profile).map((entry) => `${entry.code}:${entry.path}`)).toContain(
			'duplicate-node-id:/content/children/1/id'
		);
	});

	test('detects duplicate resource and provenance IDs in deterministic collection order', () => {
		const profile = baseProfile({
			resources: [{ id: 'r1' }, { id: 'r2' }, { id: 'r1' }],
			provenance: [{ id: 'p1' }, { id: 'p1' }, { id: 'p2' }, { id: 'p1' }]
		});

		expect(paths(profile)).toEqual([
			'duplicate-resource-id:/resources/2/id',
			'duplicate-provenance-id:/provenance/1/id',
			'duplicate-provenance-id:/provenance/3/id'
		]);
	});

	test('detects duplicate footnote IDs and dangling definition/node references', () => {
		const profile = {
			content: {
				kind: 'document',
				id: 'n1',
				children: [{
					kind: 'paragraph',
					id: 'n2',
					children: [{ kind: 'footnoteRef', id: 'n3', reference: 'fn-missing' }]
				}]
			},
			footnotes: [{ id: 'fn1' }, { id: 'fn1' }],
			references: [
				{ definitionId: 'fn-missing', nodeId: 'n-missing' },
				{ definitionId: 'fn1', nodeId: 'n3' }
			]
		};

		expect(paths(profile)).toEqual([
			'dangling-footnote-reference:/content/children/0/children/0/reference',
			'duplicate-footnote-id:/footnotes/1/id',
			'dangling-footnote-reference:/references/0/definitionId',
			'dangling-node-reference:/references/0/nodeId'
		]);
	});

	test('checks externally supplied footnote definitions without requiring profile collections', () => {
		const profile = baseProfile({
			content: {
				kind: 'document',
				id: 'n1',
				children: [{ kind: 'paragraph', id: 'n2', children: [
					{ kind: 'footnoteRef', id: 'n3', reference: 'fn2' }
				] }]
			}
		});

		expect(paths(profile, { footnoteDefinitionIds: ['fn1'] })).toEqual([
			'dangling-footnote-reference:/content/children/0/children/0/reference'
		]);
	});

	test('treats an explicit empty footnote collection as authoritative', () => {
		const profile = {
			content: {
				kind: 'document',
				id: 'n1',
				children: [{ kind: 'paragraph', id: 'n2', children: [
					{ kind: 'footnoteRef', id: 'n3', reference: 'fn1' }
				] }]
			},
			footnotes: []
		};

		expect(paths(profile)).toEqual([
			'dangling-footnote-reference:/content/children/0/children/0/reference'
		]);
	});

	test('bounds cyclic content traversal with a stable depth issue', () => {
		const children: UnknownRecord[] = [];
		const cycle: UnknownRecord = { kind: 'document', id: 'n1', children };
		children.push(cycle);

		const result = validateProfileGlobalInvariants({ content: cycle });
		const issuePaths = result.map((entry) => `${entry.code}:${entry.path}`);
		const depthIssues = result.filter((entry) => entry.code === 'depth-exceeded');

		expect(depthIssues).toHaveLength(1);
		expect(issuePaths[0]).toBe('duplicate-node-id:/content/children/0/id');
		expect(issuePaths.at(-1)).toMatch(/^depth-exceeded:\/content(?:\/children\/0)+$/);
		expect(result.length).toBeLessThan(260);
	});

	test('fails closed when schemaVersion is missing (RFC-6201)', () => {
		const { schemaVersion: _version, ...profileWithoutVersion } = baseProfile() as {
			schemaVersion?: unknown;
		};
		void _version;
		expect(
			validateDocumentProfile(profileWithoutVersion).map((entry) => `${entry.code}:${entry.path}`)
		).toEqual(['missing-field:/schemaVersion']);
	});

	test('keeps the public document validator bounded for cyclic content', () => {
		const children: UnknownRecord[] = [];
		const cycle: UnknownRecord = { kind: 'document', id: 'n1', children };
		children.push(cycle);

		let result: readonly { code: string; path: string }[] = [];
		expect(() => {
			result = validateDocumentProfile({
				metadata: { claims: [] },
				content: cycle,
				resources: [],
				diagnostics: [],
				provenance: []
			});
		}).not.toThrow();
		expect(result.some((entry) => entry.code === 'depth-exceeded')).toBe(true);
	});

	test('returns frozen global issues without modifying cyclic input', () => {
		const content: UnknownRecord = { kind: 'document', id: 'n1', children: [] };
		const profile = { content };
		const first = validateProfileGlobalInvariants(profile);
		const second = validateProfileGlobalInvariants(profile);

		expect(first).toEqual(second);
		expect(Object.isFrozen(first)).toBe(true);
		for (const entry of first) expect(Object.isFrozen(entry)).toBe(true);
		expect(content.kind).toBe('document');
	});

	test('accepts canonical provenance refs on nodes and refs-only metadata claims', () => {
		const profile = baseProfile({
			metadata: {
				claims: [{ key: 'title', value: 'Title', source: 'merged', provenanceRefs: [validProvenanceId] }]
			},
			content: {
				kind: 'document', id: 'n1', provenanceRefs: [validProvenanceId], children: []
			},
			provenance: [{ id: validProvenanceId }]
		});

		expect(paths(profile)).toEqual([]);
	});

	test('rejects malformed and dangling node and claim refs deterministically', () => {
		const profile = baseProfile({
			metadata: {
				claims: [
					{ key: 'title', value: 'Title', source: 'merged', provenanceRefs: ['bad-id'] },
					{ key: 'description', value: 'Description', source: 'merged', provenanceRefs: [validProvenanceId], confidence: 0.5 }
				]
			},
			content: {
				kind: 'document', id: 'n1', provenanceRefs: [validProvenanceId, 'prov1_NOT_HEX'], children: []
			},
			provenance: [{ id: validProvenanceId }]
		});

		const profileIssues = validateDocumentProfile(profile).map((entry) => `${entry.code}:${entry.path}`);
		expect(profileIssues).toEqual([
			'invalid-provenance-ref:/metadata/claims/0/provenanceRefs/0',
			'provenance-confidence-conflict:/metadata/claims/1/confidence',
			'invalid-provenance-ref:/content/provenanceRefs/1'
		]);

		const dangling = baseProfile({
			metadata: { claims: [{ key: 'title', value: 'Title', source: 'merged', provenanceRefs: [validProvenanceId] }] },
			content: { kind: 'document', id: 'n1', provenanceRefs: [validProvenanceId], children: [] },
			provenance: []
		});
		expect(paths(dangling)).toEqual([
			'dangling-provenance-reference:/content/provenanceRefs/0',
			'dangling-provenance-reference:/metadata/claims/0/provenanceRefs/0'
		]);
	});

	test('fails closed when the provenance registry is malformed or absent', () => {
		const withWrongRegistry = baseProfile({
			content: { kind: 'document', id: 'n1', provenanceRefs: [validProvenanceId], children: [] },
			provenance: { id: validProvenanceId }
		});
		expect(paths(withWrongRegistry)).toContain('invalid-field-type:/provenance');
		expect(paths(withWrongRegistry)).toContain('dangling-provenance-reference:/content/provenanceRefs/0');

		const withoutRegistry = {
			metadata: { claims: [] },
			content: { kind: 'document', id: 'n1', provenanceRefs: [validProvenanceId], children: [] },
			resources: [], diagnostics: []
		};
		expect(validateDocumentProfile(withoutRegistry).map((entry) => `${entry.code}:${entry.path}`)).toContain('dangling-provenance-reference:/content/provenanceRefs/0');
		expect(paths(withoutRegistry)).toContain('dangling-provenance-reference:/content/provenanceRefs/0');
	});

	test('keeps provenance registry fields closed and duplicate ids diagnosed', () => {
		const profile = baseProfile({ provenance: [{ id: validProvenanceId, history: 'copied' }, { id: validProvenanceId }] });
		expect(paths(profile)).toEqual(['duplicate-provenance-id:/provenance/1/id']);
		const claimWithExtra = baseProfile({ metadata: { claims: [{ key: 'title', value: 'Title', source: 'merged', provenanceRefs: [validProvenanceId], history: [] }] }, provenance: [{ id: validProvenanceId }] });
		expect(validateDocumentProfile(claimWithExtra).map((entry) => `${entry.code}:${entry.path}`)).toContain('unexpected-property:/metadata/claims/0/history');
		expect(validateDocumentProfile(profile).map((entry) => `${entry.code}:${entry.path}`)).toContain('unexpected-property:/provenance/0/history');
	});
});
