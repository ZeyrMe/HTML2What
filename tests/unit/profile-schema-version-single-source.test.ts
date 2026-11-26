import { describe, expect, test } from 'vitest';
import { PROFILE_SCHEMA_VERSION as DOCUMENT_VERSION } from '../../src/profile/document';
import { PROFILE_SCHEMA_VERSION as VALIDATOR_VERSION, validateDocumentProfile } from '../../src/profile/validation/validator';

/**
 * RFC-3103 Story C audit fix: the profile schema version used to be defined
 * twice (profile/document.ts and profile/validation/validator.ts) and kept
 * in sync only by a comment. The validator now imports the canonical
 * constant from the document model and re-exports it; this test pins that
 * single-source invariant so a future re-duplication fails loudly.
 */
describe('RFC-3103 profile schema version single source', () => {
	test('document and validator expose the exact same constant object', () => {
		expect(VALIDATOR_VERSION).toBe(DOCUMENT_VERSION);
	});

	test('the canonical value stays the frozen 2.0 data contract', () => {
		expect(DOCUMENT_VERSION).toEqual({ major: 2, minor: 0 });
		expect(Object.isFrozen(DOCUMENT_VERSION)).toBe(true);
		expect(Object.isFrozen(VALIDATOR_VERSION)).toBe(true);
	});

	test('profiles stamped by the factory validate against the validator version', async () => {
		const { createDocumentProfile } = await import('../../src/profile/document');
		const { createDocumentNode, createNodeId } = await import('../../src/profile/nodes');
		const { validateDocumentProfile } = await import('../../src/profile/validation/validator');
		const nodeId = createNodeId('n1');
		if (!nodeId.ok) throw new Error('expected a valid node id');
		const profile = createDocumentProfile({ claims: [] }, createDocumentNode(nodeId.id, []));
		expect(profile.schemaVersion).toBe(VALIDATOR_VERSION);
		const issues = validateDocumentProfile(
			JSON.parse(JSON.stringify(profile)) as unknown,
		);
		expect(issues).toEqual([]);
	});

	test('a profile without the version stamp fails closed at /schemaVersion (RFC-6201)', () => {
		const profileWithoutVersion = {
			metadata: { claims: [] },
			content: { kind: 'document', id: 'n1', children: [] },
			resources: [],
			diagnostics: [],
			provenance: []
		};
		const issues = validateDocumentProfile(profileWithoutVersion);
		expect(issues).toHaveLength(1);
		expect(issues[0]?.code).toBe('missing-field');
		expect(issues[0]?.path).toBe('/schemaVersion');
	});
});
