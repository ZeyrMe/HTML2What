import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import type {
	CanonicalDomNode,
	CanonicalDomNodeKind,
	DomCanonicalizerAdapter
} from '../../src/stages/normalize/dom-adapter';
import {
	DANGEROUS_URL_SCHEMES,
	findLeakedDomAttributeKeys,
	isDangerousUrl as isProfilePipelineDangerousUrl,
	isProfileAcceptableUrl,
	PROFILE_LINK_URL_SCHEMES,
	PROFILE_SECURITY_POLICY,
	VALIDATOR_ALLOWED_URL_SCHEMES
} from '../../src/profile/security';
import { canonicalizeProfile } from '../../src/stages/normalize/profile-canonicalizer';
import { isDangerousUrl as isLegacyDangerousUrl } from '../../src/utils/dom';
import { parseDocument } from '../helpers';

type TestElement = Node & { readonly getAttribute: (name: string) => string | null };

function adapt(node: Node): CanonicalDomNode {
	const kindByNodeType: Readonly<Record<number, CanonicalDomNodeKind>> = {
		1: 'element',
		3: 'text',
		4: 'cdata-section',
		7: 'processing-instruction',
		8: 'comment',
		9: 'document',
		10: 'document-type',
		11: 'document-fragment'
	};
	const kind = kindByNodeType[node.nodeType] ?? 'document-fragment';
	const tagName = kind === 'element' ? node.nodeName.toLowerCase() : undefined;
	const element = node.nodeType === 1 ? (node as TestElement) : undefined;
	let semantics: CanonicalDomNode['semantics'];
	if (tagName === 'a') {
		semantics = { role: 'link', href: element?.getAttribute('href') ?? '' };
	} else if (tagName === 'img') {
		semantics = { role: 'image', src: element?.getAttribute('src') ?? '' };
	}
	return Object.freeze({
		kind,
		tagName,
		text: kind === 'text' || kind === 'cdata-section' ? node.nodeValue ?? '' : undefined,
		semantics,
		childNodes: Object.freeze(Array.from(node.childNodes, adapt)),
		location: undefined
	});
}

const adapter: DomCanonicalizerAdapter<Node> = { adapt };

function canonicalizeBody(html: string) {
	const document = parseDocument(`<html><body>${html}</body></html>`);
	if (document.body === null) throw new Error('test document has no body');
	return canonicalizeProfile(document.body, adapter);
}

describe(`RFC-3203 Story B Profile security (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('keeps legacy pipeline URL behavior while sharing one implementation', () => {
		const values = [
			'javascript:alert(1)',
			'data:text/html,<script>x</script>',
			'blob:https://evil.example/id',
			'vbscript:msgbox(1)',
			'file:///etc/passwd',
			'https://example.com/page',
			'data:image/png;base64,AAAA'
		];

		for (const value of values) {
			expect(isProfilePipelineDangerousUrl(value)).toBe(isLegacyDangerousUrl(value));
		}
	});

	test('uses a fail-closed Profile URL allowlist and defeats scheme evasion', () => {
		expect(isProfileAcceptableUrl('https://example.com/a', 'href')).toBe(true);
		expect(isProfileAcceptableUrl('mailto:user@example.com', 'href')).toBe(true);
		expect(isProfileAcceptableUrl('/relative/path', 'href')).toBe(true);
		expect(isProfileAcceptableUrl('#section', 'src')).toBe(true);

		for (const value of [
			'javascript:alert(1)',
			'java\tscript:alert(1)',
			'java script:alert(1)',
			'java\u0000script:alert(1)',
			'data:image/png;base64,AAAA',
			'ftp://example.com/file',
			'tel:+1234567',
			'custom:payload'
		]) {
			expect(isProfileAcceptableUrl(value, 'href')).toBe(false);
			expect(isProfileAcceptableUrl(value, 'src')).toBe(false);
		}
	});

	test('canonicalizer rejects unsafe adapter URLs before Profile output', () => {
		const unsafe = canonicalizeBody('<p>Keep <a href="javascript:alert(1)">bad</a> text</p><img src="data:text/html,x">');
		const safe = canonicalizeBody('<p>Keep <a href="https://example.com">good</a> text</p>');

		expect(unsafe.issues.map((issue) => issue.code)).toContain('unsafe-adapter-url');
		expect(JSON.stringify(unsafe.profile)).not.toMatch(/javascript:|data:text\/html/);
		expect(unsafe.validation.ok).toBe(true);
		expect(safe.validation.ok).toBe(true);
		expect(safe.root.children[0]).toMatchObject({
			kind: 'paragraph',
			children: [{ kind: 'text', value: 'Keep ' }, { kind: 'link', href: 'https://example.com' }, { kind: 'text', value: ' text' }]
		});
	});

	test('provides frozen, auditable policy snapshots and detects leaked DOM keys', () => {
		expect(Object.isFrozen(DANGEROUS_URL_SCHEMES)).toBe(true);
		expect(Object.isFrozen(PROFILE_LINK_URL_SCHEMES)).toBe(true);
		expect(Object.isFrozen(VALIDATOR_ALLOWED_URL_SCHEMES)).toBe(true);
		expect(Object.isFrozen(PROFILE_SECURITY_POLICY)).toBe(true);
		expect(PROFILE_SECURITY_POLICY.profileLinkSchemes).toEqual([...PROFILE_LINK_URL_SCHEMES]);
		expect(PROFILE_SECURITY_POLICY.validatorAllowedSchemes).toEqual([...VALIDATOR_ALLOWED_URL_SCHEMES]);

		const leaked = findLeakedDomAttributeKeys({
			kind: 'paragraph',
			id: 'n1',
			class: 'private',
			style: 'display:none',
			'data-token': 'secret',
			onclick: 'alert(1)',
			srcdoc: '<script>x</script>'
		});
		expect(leaked).toEqual([
			' /class'.trim(),
			' /data-token'.trim(),
			' /onclick'.trim(),
			' /srcdoc'.trim(),
			' /style'.trim()
		]);
	});

	test('security policy stays DOM-free and independent of parser/exporter modules', () => {
		const source = [
			readFileSync('src/profile/security/url-policy.ts', 'utf8'),
			readFileSync('src/profile/security/attribute-policy.ts', 'utf8')
		].join('\n');
		expect(source).not.toMatch(/from\s+['"][^'"]*(?:linkedom|jsdom|rules?|exporter|utils\/dom)[^'"]*['"]/i);
		expect(source).not.toMatch(/\b(?:document|window|fetch)\s*\./i);
	});
});
