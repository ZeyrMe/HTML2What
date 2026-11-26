import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	PROFILE_SCHEMA_VERSION,
	validateDocumentProfile,
	validateProfileNode,
	type ProfileValidationIssue
} from '../../src/profile/validation/validator';

type UnknownRecord = Record<string, unknown>;

function text(id: string, value = 'text'): UnknownRecord {
	return { kind: 'text', id, value };
}

function paragraph(id: string, children: readonly UnknownRecord[] = [text(`${id}1`)]): UnknownRecord {
	return { kind: 'paragraph', id, children };
}

function validNodes(): readonly [string, UnknownRecord][] {
	const inline = text('n2');
	const block = paragraph('n3');
	return [
		['text', text('n1')],
		['document', { kind: 'document', id: 'n4', children: [block] }],
		['unknownBlock', { kind: 'unknownBlock', id: 'n5', reason: 'unsupported-element', children: [inline] }],
		['unknownInline', { kind: 'unknownInline', id: 'n6', reason: 'unsupported-inline', children: [inline] }],
		['heading', { kind: 'heading', id: 'n7', level: 2, children: [inline] }],
		['paragraph', paragraph('n8')],
		['blockquote', { kind: 'blockquote', id: 'n9', children: [block] }],
		['list', { kind: 'list', id: 'n10', ordered: true, items: [{ kind: 'listItem', id: 'n11', children: [block] }] }],
		['listItem', { kind: 'listItem', id: 'n12', children: [block] }],
		['codeBlock', { kind: 'codeBlock', id: 'n13', value: 'const answer = 42;', language: 'typescript' }],
		['mathBlock', { kind: 'mathBlock', id: 'n14', value: 'x^2' }],
		['table', { kind: 'table', id: 'n15', rows: [{ cells: [{ header: true, children: [{ kind: 'paragraph', id: 'n16', children: [inline] }] }] }] }],
		['figure', { kind: 'figure', id: 'n16', children: [block], caption: [inline] }],
		['callout', { kind: 'callout', id: 'n17', calloutKind: 'warning', children: [block] }],
		['thematicBreak', { kind: 'thematicBreak', id: 'n18' }],
		['emphasis', { kind: 'emphasis', id: 'n19', children: [inline] }],
		['strong', { kind: 'strong', id: 'n20', children: [inline] }],
		['delete', { kind: 'delete', id: 'n21', children: [inline] }],
		['codeInline', { kind: 'codeInline', id: 'n22', value: 'x++' }],
		['mathInline', { kind: 'mathInline', id: 'n23', value: '\\alpha' }],
		['link', { kind: 'link', id: 'n24', href: 'https://example.com/docs', title: 'Docs', children: [inline] }],
		['image', { kind: 'image', id: 'n25', src: '/images/cover.png', alt: 'Cover', title: 'Cover image' }],
		['break', { kind: 'break', id: 'n26' }],
		['footnoteRef', { kind: 'footnoteRef', id: 'n27', reference: 'note-1' }]
	];
}

function issuePaths(issues: readonly ProfileValidationIssue[]): readonly string[] {
	return issues.map((entry) => `${entry.code}:${entry.path}`);
}

describe('RFC-3103 Story A profile validator', () => {
	test.each(validNodes())('accepts the %s node contract', (_kind, node) => {
		expect(validateProfileNode(node)).toEqual([]);
	});

	test('accepts a complete document profile and preserves empty/null distinctions', () => {
		const profile = {
			schemaVersion: PROFILE_SCHEMA_VERSION,
			metadata: {
				claims: [
					{ key: 'title', value: null, source: 'og:title', confidence: 0.5 },
					{ key: 'author', value: '', source: 'meta:author', confidence: 1 }
				]
			},
			content: { kind: 'document', id: 'n1', children: [paragraph('n2')] },
			resources: [],
			diagnostics: [],
			provenance: []
		};

		expect(validateDocumentProfile(profile)).toEqual([]);
	});

	test('fails closed for primitive roots and missing required fields', () => {
		expect(issuePaths(validateProfileNode(null))).toEqual(['not-an-object:$']);
		expect(issuePaths(validateProfileNode([]))).toEqual(['not-an-object:$']);
		expect(issuePaths(validateProfileNode({ kind: 'text', id: 'n1' }))).toEqual([
		'missing-field:$/value'
	]);
		expect(issuePaths(validateProfileNode({ kind: 'paragraph', id: 'n1' }))).toEqual([
		'missing-field:$/children'
	]);
	});

	test('rejects invalid kinds, ids, fields, and unknown properties deterministically', () => {
		const node = {
			kind: 'text',
			id: 'dom-id',
			value: 123,
			'z/key': true,
			'a~key': true
		};
		expect(issuePaths(validateProfileNode(node))).toEqual([
			'invalid-node-id:$/id',
			'unexpected-property:$/a~0key',
			'unexpected-property:$/z~1key',
			'invalid-field-type:$/value'
		]);
		expect(issuePaths(validateProfileNode({ kind: 'not-a-kind', id: 'n1' }))).toEqual([
			'invalid-kind:$/kind'
		]);
	});

	test('rejects block and inline nodes in the wrong child slots', () => {
		const inlineWithBlock = { kind: 'paragraph', id: 'n1', children: [paragraph('n2')] };
		const documentWithInline = { kind: 'document', id: 'n3', children: [text('n4')] };

		expect(issuePaths(validateProfileNode(inlineWithBlock))).toContain(
			'invalid-child:$/children/0/kind'
		);
		expect(issuePaths(validateProfileNode(documentWithInline))).toContain(
			'invalid-child:$/children/0/kind'
		);
	});

	test('validates URL schemes with a fail-closed allowlist', () => {
		for (const href of ['https://example.com', 'mailto:person@example.com', '/relative', '#fragment']) {
			expect(validateProfileNode({ kind: 'link', id: 'n1', href, children: [] })).toEqual([]);
		}
		for (const href of ['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'ftp://example.com']) {
			expect(issuePaths(validateProfileNode({ kind: 'link', id: 'n1', href, children: [] }))).toEqual([
			'dangerous-url:$/href'
		]);
		}
		expect(issuePaths(validateProfileNode({ kind: 'image', id: 'n1', src: 'data:image/png;base64,AAAA' }))).toEqual([
			'dangerous-url:$/src'
		]);
	});

	test('validates language, latex, location, callout, and footnote constraints', () => {
		expect(issuePaths(validateProfileNode({ kind: 'codeBlock', id: 'n1', value: '', language: 'bad language' }))).toEqual([
			'invalid-language:$/language'
		]);
		expect(issuePaths(validateProfileNode({ kind: 'mathInline', id: 'n1', value: 'x\u0000' }))).toEqual([
			'invalid-latex:$/value'
		]);
		expect(issuePaths(validateProfileNode({
			kind: 'paragraph',
			id: 'n1',
			location: { startLine: 2, startColumn: 1, endLine: 1, endColumn: 1, extra: true },
			children: []
		}))).toEqual([
			'unexpected-property:$/location/extra',
			'invalid-location:$/location'
		]);
		expect(validateProfileNode({ kind: 'callout', id: 'n1', calloutKind: 'danger', children: [] })).toEqual([]);
		expect(issuePaths(validateProfileNode({ kind: 'callout', id: 'n1', calloutKind: 'not-a-kind', children: [] }))).toEqual([
			'invalid-callout-kind:$/calloutKind'
		]);
		expect(issuePaths(validateProfileNode({ kind: 'callout', id: 'n1', calloutKind: 'info', title: '', fold: '?', children: [] }))).toEqual([
			'invalid-callout-title:$/title',
			'invalid-callout-fold:$/fold'
		]);
		expect(issuePaths(validateProfileNode({ kind: 'footnoteRef', id: 'n1', reference: '' }))).toEqual([
			'invalid-footnote-reference:$/reference'
		]);
	});

	test('reports table paths as valid JSON Pointers and recurses into every cell', () => {
		const table = {
			kind: 'table',
			id: 'n1',
			rows: [{ cells: [{ header: false, children: ['not-a-node'] }] }]
		};
		expect(issuePaths(validateProfileNode(table))).toEqual([
			'invalid-child:$/rows/0/cells/0/children/0',
			'not-an-object:$/rows/0/cells/0/children/0'
		]);
	});

	test('rejects document schema omissions and unknown fields', () => {
		const profile = {
			schemaVersion: PROFILE_SCHEMA_VERSION,
			metadata: { claims: [], extra: true },
			content: { kind: 'document', id: 'n1', children: [] },
			resources: [],
			diagnostics: [],
			provenance: [],
			future: true
		};
		expect(issuePaths(validateDocumentProfile(profile))).toEqual([
			'unexpected-property:/future',
			'unexpected-property:/metadata/extra'
		]);
		expect(issuePaths(validateDocumentProfile({}))).toEqual([
			'missing-field:/schemaVersion',
			'missing-field:/metadata',
			'invalid-field-type:/content',
			'missing-field:/resources',
			'missing-field:/diagnostics',
			'missing-field:/provenance'
		]);
	});

	test('fails closed when schemaVersion is missing (RFC-6201)', () => {
		const profileWithoutVersion = {
			metadata: { claims: [] },
			content: { kind: 'document', id: 'n1', children: [] },
			resources: [],
			diagnostics: [],
			provenance: []
		};
		expect(issuePaths(validateDocumentProfile(profileWithoutVersion))).toEqual([
			'missing-field:/schemaVersion'
		]);
	});

	test('returns frozen deterministic issues without mutating input', () => {
		const node = { kind: 'text', id: 'n1', value: 123, extra: true };
		const before = JSON.stringify(node);
		const first = validateProfileNode(node);
		const second = validateProfileNode(node);

		expect(first).toEqual(second);
		expect(Object.isFrozen(first)).toBe(true);
		for (const entry of first) expect(Object.isFrozen(entry)).toBe(true);
		expect(JSON.stringify(node)).toBe(before);
	});

		test('keeps the validator DOM-free and independent of runtime adapters', () => {
		const source = readFileSync('src/profile/validation/validator.ts', 'utf8');
		expect(source).not.toMatch(/from\s+['"][^'"]*dom[^'"]*['"]/i);
		expect(source).not.toMatch(/from\s+['"](?:\.\.\/)+(?:rules|exporter)/i);
		expect(source).not.toMatch(/\b(?:window|fetch|XMLHttpRequest)\s*[.(]/);
	});
});
