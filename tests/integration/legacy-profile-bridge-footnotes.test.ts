import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { isRecord } from '../../src/utils/unknown';
import {
	canonicalizeProfile,
	createNodeIdSequence,
	type NodeIdSequence
} from '../../src/stages/normalize/profile-canonicalizer';
import {
	createStandardDomAdapter,
	standardDomAdapterUnknownHandler,
	type HostNodeLike
} from '../../src/stages/normalize/standard-dom-adapter';
import { renderMarkdownThroughProfile } from '../../src/stages/normalize/markdown-export-bridge';

function collectNodeIds(value: unknown, output: string[] = []): string[] {
	if (!isRecord(value)) return output;
	if (typeof value.id === 'string') output.push(value.id);
	if ('content' in value) collectNodeIds(value.content, output);
	if (Array.isArray(value.children)) {
		for (const child of value.children) collectNodeIds(child, output);
	}
	return output;
}

function canonicalizeFragment(html: string, nodeIdSequence: NodeIdSequence) {
	const doc = parseDocument('<html><body></body></html>');
	const fragment = doc.createElement('div');
	fragment.innerHTML = html;
	return canonicalizeProfile(fragment as HostNodeLike, createStandardDomAdapter(), {
		onUnknownNode: standardDomAdapterUnknownHandler,
		nodeIdSequence
	});
}

describe('RFC-5102 Story C Profile bridge footnotes', () => {
	test('shares one node-id sequence across nested canonicalizer runs', () => {
		const sequence = createNodeIdSequence();
		const first = canonicalizeFragment('<p>definition</p>', sequence);
		const second = canonicalizeFragment('<p>main <em>content</em></p>', sequence);
		const ids = [...collectNodeIds(first.profile), ...collectNodeIds(second.profile)];

		expect(ids.length).toBeGreaterThan(0);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toEqual(expect.arrayContaining(['n1', 'n2']));
	});

	test('renders a real footnote definition through the production Profile bridge', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<p>Body<sup id="fnref:alpha-1">1</sup></p>',
			'<div id="footnotes"><ol><li id="fn:alpha"><p>Definition text.</p></li></ol></div>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe('Body[^alpha]\n\n[^alpha]: Definition text.');
	});
});
