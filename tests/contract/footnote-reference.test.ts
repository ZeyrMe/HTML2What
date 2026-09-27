/**
 * RFC-6201 — footnote reference evidence reader contract tests.
 *
 * Covers the read-only `readFootnoteReferences` evidence reader only:
 * multiple references with deterministic order, numeric anchors, sup /
 * inline / sidenote shapes, href/id/data/role/class evidence, equation
 * and plain-number false positives, backlink separation, repeatability,
 * and fail-closed errors. Definition recovery and linking live in the
 * definition reader / recover handler contracts and are deliberately not
 * asserted here. No existing goldens are touched.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { DomElement, DomNode, DomTextualNode } from '../../src/handlers/contracts';
import {
	MAX_FOOTNOTE_EVIDENCE_NODES,
	readFootnoteReferences,
} from '../../src/handlers/footnotes/evidence-reader';
import { parseDocument } from '../helpers';

const FIXTURES_DIR = join(__dirname, '..', 'fixtures');

interface StructuralNode {
	nodeType?: number;
	tagName?: string;
	attributes?: Iterable<{ name?: unknown; value?: unknown }>;
	childNodes?: Iterable<unknown>;
	textContent?: unknown;
}

interface MutableElement {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	textContent: string;
}

function snapshot(node: unknown, parent: MutableElement | null = null): DomNode {
	const source = node as StructuralNode;
	if (source.nodeType !== 1) {
		const textual: DomTextualNode = {
			nodeKind: source.nodeType === 4 ? 'cdata-section' : source.nodeType === 8 ? 'comment' : 'text',
			text: String(source.textContent ?? ''),
		};
		return textual;
	}

	const attributes: Record<string, string> = {};
	for (const attribute of source.attributes ?? []) {
		if (typeof attribute.name === 'string' && typeof attribute.value === 'string') {
			attributes[attribute.name] = attribute.value;
		}
	}
	const element: MutableElement = {
		nodeKind: 'element',
		tagName: String(source.tagName ?? '').toLowerCase(),
		attributes,
		childNodes: [],
		parent,
		textContent: String(source.textContent ?? ''),
	};
	element.childNodes = Array.from(source.childNodes ?? [], child => snapshot(child, element));
	return element;
}

function portFromHtml(html: string, selector = 'body'): DomElement {
	const document = parseDocument(`<!doctype html><html><body>${html}</body></html>`);
	const element = document.querySelector(selector);
	if (!element) throw new Error(`selector '${selector}' did not match`);
	return snapshot(element) as DomElement;
}

function portFromFixture(name: string, selector = 'body'): DomElement {
	const html = readFileSync(join(FIXTURES_DIR, name), 'utf-8');
	return portFromHtml(html, selector);
}

/** Plain projection (no element identity) for structural comparisons. */
interface ProjectedReference {
	kind: string;
	candidateId: string;
	label: string;
	marker: string | undefined;
	order: number;
	evidence: readonly string[];
}

function project(result: ReturnType<typeof readFootnoteReferences>): ProjectedReference[] {
	if (!result.ok) throw new Error('expected ok result');
	return result.value.references.map(ref => ({
		kind: ref.kind,
		candidateId: ref.candidateId,
		label: ref.label,
		marker: ref.marker,
		order: ref.order,
		evidence: ref.evidence,
	}));
}

function projectRejected(result: ReturnType<typeof readFootnoteReferences>): Array<{ kind: string; label: string; reason: string }> {
	if (!result.ok) throw new Error('expected ok result');
	return result.value.rejected.map(rej => ({ kind: rej.kind, label: rej.label, reason: rej.reason }));
}

describe(`RFC-6201 footnote reference evidence reader (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('multiple sup-wrapped anchor references get deterministic ids and order', () => {
		const root = portFromHtml(
			`<p>First claim<sup class="footnote-reference" id="fnref1"><a href="#fn:1">1</a></sup> and second<sup class="footnote-reference" id="fnref2"><a href="#fn:2">2</a></sup>.</p>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(2);
		expect(project(result)).toEqual([
			{
				kind: 'sup',
				candidateId: 'fn:1',
				label: '1',
				marker: '1',
				order: 1,
				evidence: ['id', 'class', 'href'],
			},
			{
				kind: 'sup',
				candidateId: 'fn:2',
				label: '2',
				marker: '2',
				order: 2,
				evidence: ['id', 'class', 'href'],
			},
		]);
		// The nested anchors merge into their accepted sup wrappers.
		expect(result.value.references.every(ref => ref.element === root ? false : ref.kind === 'sup')).toBe(true);
	});

	test('numeric anchor references (`#refN` fragments) are candidates', () => {
		const root = portFromHtml(
			`<p>Study A <a href="#ref1">[1]</a> and study B <a href="#ref2">[2]</a>.</p>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(2);
		expect(result.value.references[0]?.kind).toBe('anchor');
		expect(result.value.references[0]?.candidateId).toBe('ref1');
		expect(result.value.references[0]?.marker).toBe('1');
		expect(result.value.references[1]?.candidateId).toBe('ref2');
		expect(result.value.references[1]?.order).toBe(2);
	});

	test('equation cross-references are rejected, never references', () => {
		const result = readFootnoteReferences(portFromHtml(
			`<p>By the theorem (<a href="#thm-residue">1</a>) and lemma (<a href="#eq-2">2</a>) and named (<a href="#triangle-ineq">3</a>).</p>`
		));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(0);
		const reasons = projectRejected(result).map(rej => rej.reason);
		expect(reasons).toEqual([
			'equation-like-fragment',
			'equation-like-fragment',
			'equation-like-fragment',
		]);
	});

	test('plain numeric content and bare sup digits are not misreported', () => {
		const root = portFromHtml(
			`<p>We ran 3 trials and shipped 2 features.<sup>1</sup><sup>2</sup></p>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(0);
		// The paragraph text itself is neither candidate nor near-miss; only
		// the footnote-shaped bare sups are reported as near misses.
		expect(projectRejected(result)).toEqual([
			{ kind: 'sup', label: '1', reason: 'no-structural-evidence' },
			{ kind: 'sup', label: '2', reason: 'no-structural-evidence' },
		]);
	});

	test('inline span references (data/id evidence) are candidates', () => {
		const root = portFromHtml(
			`<p>Claim<span class="footnote-link" data-footnote-id="note-9">9</span> and <span class="footnote-reference" id="fnref42">42</span>.</p>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{
				kind: 'inline',
				candidateId: 'note-9',
				label: '9',
				marker: '9',
				order: 1,
				evidence: ['data-attr', 'class'],
			},
			{
				kind: 'inline',
				candidateId: '42',
				label: '42',
				marker: '42',
				order: 2,
				evidence: ['id', 'class'],
			},
		]);
	});

	test('noteref role and data-type anchors are candidates via role/data evidence', () => {
		const root = portFromHtml(
			`<p>See <a role="doc-noteref" href="#fn7">7</a> and <a data-type="noteref" href="ch01.html#ch01fn3">3</a>.</p>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'anchor', candidateId: 'fn7', label: '7', marker: '7', order: 1, evidence: ['role', 'href'] },
			{ kind: 'anchor', candidateId: 'ch01fn3', label: '3', marker: '3', order: 2, evidence: ['data-attr', 'href'] },
		]);
	});

	test('backlink-shaped anchors are separated from references', () => {
		const root = portFromHtml(
			`<p><sup id="fnref:1"><a href="#fn:1">1</a></sup></p>` +
			`<ol><li id="fn:1">Text <a class="footnum" id="fn.1" href="#fnr.1" role="doc-backlink">1</a></li></ol>`
		);
		const result = readFootnoteReferences(root);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'sup', candidateId: 'fn:1', label: '1', marker: '1', order: 1, evidence: ['id', 'href'] },
		]);
		expect(projectRejected(result)).toEqual([{ kind: 'anchor', label: '1', reason: 'backlink' }]);
	});

	test('reading is pure and repeatable on the same snapshot', () => {
		const root = portFromFixture('footnotes--google-docs-ftnt.html');
		const first = readFootnoteReferences(root);
		const second = readFootnoteReferences(root);
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		expect(project(second)).toEqual(project(first));
		expect(projectRejected(second)).toEqual(projectRejected(first));
	});

	test('fail-closed on non-element input', () => {
		expect(readFootnoteReferences(null)).toEqual({
			ok: false,
			error: { code: 'not-an-element', message: expect.any(String) },
		});
		expect(readFootnoteReferences('a')).toEqual({
			ok: false,
			error: { code: 'not-an-element', message: expect.any(String) },
		});
	});

	test('fail-closed on pathologically large subtrees', () => {
		const wide = `<i>x</i>${`<i>y</i>`.repeat(MAX_FOOTNOTE_EVIDENCE_NODES)}`;
		const root = portFromHtml(wide);
		const result = readFootnoteReferences(root);
		expect(result).toEqual({
			ok: false,
			error: { code: 'too-large', message: expect.any(String) },
		});
	});

	test('fixture: numeric-anchor-id — three ordered anchor candidates', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--numeric-anchor-id.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'anchor', candidateId: 'ref1', label: '[1]', marker: '1', order: 1, evidence: ['href'] },
			{ kind: 'anchor', candidateId: 'ref2', label: '[2]', marker: '2', order: 2, evidence: ['href'] },
			{ kind: 'anchor', candidateId: 'ref3', label: '[3]', marker: '3', order: 3, evidence: ['href'] },
		]);
		// Definition-side `a.reference-number` anchors are not references.
		expect(result.value.rejected).toHaveLength(0);
	});

	test('fixture: google-docs-ftnt — sup#ftnt_refN wrapper candidates', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--google-docs-ftnt.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'sup', candidateId: 'ftnt1', label: '[1]', marker: '1', order: 1, evidence: ['id', 'href'] },
			{ kind: 'sup', candidateId: 'ftnt2', label: '[2]', marker: '2', order: 2, evidence: ['id', 'href'] },
		]);
		// Definition-side backlinks (p#ftntN → a[href="#ftnt_refN"]) are
		// reported as backlinks, not references.
		expect(projectRejected(result)).toEqual([
			{ kind: 'anchor', label: '[1]', reason: 'backlink' },
			{ kind: 'anchor', label: '[2]', reason: 'backlink' },
		]);
	});

	test('fixture: wikipedia-references — sup.reference candidates with cite_note ids', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--wikipedia-references.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const refs = project(result);
		expect(refs).toHaveLength(5);
		expect(refs[0]).toMatchObject({ kind: 'sup', candidateId: 'cite_note-1', marker: '1', order: 1 });
		expect(refs[1]).toMatchObject({ candidateId: 'cite_note-2', order: 2 });
		expect(refs[4]).toMatchObject({ candidateId: 'cite_note-smithjones2020-4', order: 5 });
		expect(refs.every(ref => ref.evidence.includes('class') && ref.evidence.includes('href'))).toBe(true);
	});

	test('fixture: orgmode-css-sidenotes — label.footref sidenote candidates, backlinks separated', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--orgmode-css-sidenotes.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'sidenote', candidateId: 'fn.1', label: '1', marker: '1', order: 1, evidence: ['data-attr', 'class'] },
			{ kind: 'sidenote', candidateId: 'fn.2', label: '2', marker: '2', order: 2, evidence: ['data-attr', 'class'] },
			{ kind: 'sidenote', candidateId: 'fn.3', label: '3', marker: '3', order: 3, evidence: ['data-attr', 'class'] },
		]);
		// Footer `a.footnum` backlinks (role="doc-backlink", href="#fnr.N")
		// are definition-side; the numeric sup inside each sidenote body is
		// a bare near miss. Neither may appear as a reference.
		expect(project(result).map(ref => ref.kind)).toEqual(['sidenote', 'sidenote', 'sidenote']);
		const rejected = projectRejected(result);
		expect(rejected.filter(rej => rej.kind === 'anchor').every(rej => rej.reason === 'backlink')).toBe(true);
		expect(rejected.some(rej => rej.reason === 'backlink')).toBe(true);
	});

	test('fixture: inline-footnote-span — inline-footnote containers are candidates', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--inline-footnote-span.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const refs = project(result);
		expect(refs).toHaveLength(3);
		expect(refs.every(ref => ref.kind === 'sidenote' && ref.evidence.includes('class'))).toBe(true);
		expect(refs.map(ref => ref.order)).toEqual([1, 2, 3]);
	});

	test('fixture: no-false-positive-equation-refs — zero candidates', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--no-false-positive-equation-refs.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(0);
		const reasons = projectRejected(result).map(rej => rej.reason);
		expect(reasons.length).toBeGreaterThan(0);
		expect(reasons.every(reason => reason === 'equation-like-fragment' || reason === 'opaque-fragment')).toBe(true);
	});

	test('fixture: hr-sup-numbered — bare sups stay non-candidates for the reference reader', () => {
		const result = readFootnoteReferences(portFromFixture('footnotes--hr-sup-numbered.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.references).toHaveLength(0);
		expect(projectRejected(result)).toEqual([
			{ kind: 'sup', label: '1', reason: 'no-structural-evidence' },
			{ kind: 'sup', label: '2', reason: 'no-structural-evidence' },
			{ kind: 'sup', label: '1', reason: 'no-structural-evidence' },
			{ kind: 'sup', label: '2', reason: 'no-structural-evidence' },
		]);
	});

	test('fixture: arxiv footnote marks — ltx_note_mark sups are candidates', () => {
		const result = readFootnoteReferences(portFromFixture('issues--144-arxiv-footnote-marks.html'));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const refs = project(result);
		expect(refs.length).toBeGreaterThan(0);
		expect(refs.every(ref => ref.kind === 'sup' && ref.evidence.includes('class'))).toBe(true);
		expect(refs.map(ref => ref.order)).toEqual(refs.map((_, i) => i + 1));
	});

	test('keeps protected code and pre subtrees out of the candidate stream', () => {
		const result = readFootnoteReferences(portFromHtml(
			'<p>Visible <sup class="footnote-reference"><a href="#fn-1">1</a></sup></p>' +
			'<pre><sup class="footnote-reference"><a href="#fn-2">2</a></sup></pre>' +
			'<code><a class="footnote-ref" href="#fn-3">3</a></code>'
		));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{ kind: 'sup', candidateId: 'fn-1', label: '1', marker: '1', order: 1, evidence: ['class', 'href'] },
		]);
	});

	test('accepts doc-biblioref anchors and merges descendant anchors into an inline wrapper', () => {
		const result = readFootnoteReferences(portFromHtml(
			'<p><span class="footnote-link" data-footnote-id="note-4"><a role="doc-biblioref" href="#opaque-note">4</a></span></p>'
		));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(project(result)).toEqual([
			{
				kind: 'inline',
				candidateId: 'note-4',
				label: '4',
				marker: '4',
				order: 1,
				evidence: ['data-attr', 'class'],
			},
		]);
	});
});
