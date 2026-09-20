/**
 * RFC-4402 Story A — math evidence reader self-check (dev harness).
 *
 * Not part of the runtime bundle or the Vitest suites (Story A's contract
 * tests live in tests/contract/math-evidence.test.ts). This script wires the
 * DOM-free reader to a linkedom-backed structural adapter and exercises it
 * against every math fixture, checking:
 *
 *  1. totality — the reader never throws on any fixture element;
 *  2. read-only — the working document is byte-identical before/after;
 *  3. coverage — each fixture yields at least one recoverable formula
 *     (fixtures with unrecoverable formulas must yield a 'failed' record);
 *  4. hidden semantics — KaTeX/MathJax a11y MathML is reported as hidden
 *     evidence, never dropped;
 *  5. fail-closed — malformed inputs return structured errors.
 *
 * Usage: node scripts/selfcheck-math-evidence.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import {
	looksLikeMathElement,
	readMathEvidence,
} from '../src/handlers/math/evidence-reader.ts';
import type { DomElement, DomTextualNode, DomNode } from '../src/handlers/contracts.ts';

// ---------------------------------------------------------------------------
// linkedom → structural DomElement port (snapshot adapter, read-only use)
// ---------------------------------------------------------------------------

interface MutableSnapshot {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: DomElement | null;
	textContent: string;
}

function snapshotTree(node: unknown): MutableSnapshot {
	const element = node as {
		tagName?: unknown;
		attributes?: unknown;
		childNodes?: unknown;
		textContent?: unknown;
	};
	const attributes: Record<string, string> = {};
	const attrMap = element.attributes as
		| Iterable<{ name?: unknown; value?: unknown }>
		| undefined;
	if (attrMap && typeof attrMap[Symbol.iterator] === 'function') {
		for (const attr of attrMap) {
			const name = (attr as { name?: unknown }).name;
			const value = (attr as { value?: unknown }).value;
			if (typeof name === 'string' && typeof value === 'string') {
				attributes[name] = value;
			}
		}
	}
	const children: DomNode[] = [];
	const childNodes = element.childNodes as Iterable<unknown> | undefined;
	if (childNodes && typeof childNodes[Symbol.iterator] === 'function') {
		for (const child of childNodes) {
			const kind = (child as { nodeType?: unknown }).nodeType;
			if (kind === 1) {
				children.push(snapshotTree(child));
			} else if (kind === 3 || kind === 4 || kind === 8) {
				const textual: DomTextualNode = {
					nodeKind: kind === 3 ? 'text' : kind === 4 ? 'cdata-section' : 'comment',
					text: String((child as { textContent?: unknown }).textContent ?? ''),
				};
				children.push(textual);
			}
		}
	}
	const snapshot: MutableSnapshot = {
		nodeKind: 'element',
		tagName: String(element.tagName ?? '').toLowerCase(),
		attributes,
		childNodes: children,
		parent: null,
		textContent: String(element.textContent ?? ''),
	};
	for (const child of children) {
		if (child.nodeKind === 'element') (child as { parent?: unknown }).parent = snapshot;
	}
	return snapshot;
}

function toPort(snapshot: MutableSnapshot): DomElement {
	return snapshot as unknown as DomElement;
}

// ---------------------------------------------------------------------------
// Self-check
// ---------------------------------------------------------------------------

let failures = 0;
let checked = 0;

function expect(condition: boolean, message: string): void {
	checked += 1;
	if (!condition) {
		failures += 1;
		console.error(`  FAIL: ${message}`);
	}
}

const fixturesDir = path.resolve('tests/fixtures');
const fixtures = fs
	.readdirSync(fixturesDir)
	.filter((name) => name.startsWith('math--') && name.endsWith('.html'))
	.sort();

for (const fixture of fixtures) {
	const html = fs.readFileSync(path.join(fixturesDir, fixture), 'utf8');
	const { document } = parseHTML(html);
	const before = (document as unknown as { toString(): string }).toString();

	// Find candidate elements structurally: walk once and keep math-shaped
	// nodes. Plain images are always candidates — the reader's image branch
	// decides from alt/src whether LaTeX is recoverable.
	const candidates: DomElement[] = [];
	const queue: unknown[] = [document.body];
	while (queue.length > 0) {
		const node = queue.shift() as { childNodes?: Iterable<unknown>; nodeType?: number; tagName?: unknown } | null;
		if (node === null || node === undefined) continue;
		if ((node.nodeType ?? 1) === 1) {
			const port = toPort(snapshotTree(node));
			if (looksLikeMathElement(port) || port.tagName === 'img') candidates.push(port);
		}
		for (const child of node.childNodes ?? []) queue.push(child);
	}

	let recovered = 0;
	let failedRecords = 0;
	let hiddenEvidence = 0;
	let readerErrors = 0;

	for (const candidate of candidates) {
		let result;
		try {
			result = readMathEvidence(candidate);
		} catch (err) {
			readerErrors += 1;
			console.error(`  FAIL: reader threw on ${fixture}: ${String(err)}`);
			failures += 1;
			continue;
		}
		if (!result.ok) {
			// Structured errors are legal, but only for oversized subtrees.
			expect(
				result.error.code === 'too-large',
				`${fixture}: unexpected reader error ${result.error.code}`,
			);
			continue;
		}
		const evidence = result.value;
		expect(
			evidence.primaryIndex === -1 ||
				evidence.primaryIndex === 0 ||
				evidence.primaryIndex < evidence.representations.length,
			`${fixture}: primaryIndex out of range`,
		);
		if (evidence.sourceKind === 'failed' && evidence.representations.length === 0) {
			failedRecords += 1;
		}
		if (evidence.sourceKind !== 'failed') recovered += 1;
		for (const rep of evidence.representations) {
			if (rep.hidden) hiddenEvidence += 1;
			expect(
				rep.format !== 'none' || rep.payload === '',
				`${fixture}: presence-only evidence must carry empty payload`,
			);
		}
	}

	const after = (document as unknown as { toString(): string }).toString();
	expect(after === before, `${fixture}: reader mutated the working document`);

	// Fixture-level expectations.
	switch (fixture) {
		case 'math--katex-data-math.html':
			// data-math attributes only; no hidden .katex-mathml copy exists here.
			expect(recovered > 0, `${fixture}: expected recoverable data-math evidence`);
			break;
		case 'math--katex.html':
		case 'math--katex-centraliser.html':
		case 'math--katex-data-math.html':
			expect(recovered > 0, `${fixture}: expected recoverable KaTeX evidence`);
			expect(hiddenEvidence > 0, `${fixture}: expected hidden .katex-mathml evidence`);
			break;
		case 'math--mathjax.html':
		case 'math--mathjax-svg.html':
		case 'math--mathjax-tagged-equation.html':
			expect(recovered > 0, `${fixture}: expected recoverable MathJax evidence`);
			break;
		case 'math--mathjax-chtml-no-assistive.html':
			expect(recovered > 0, `${fixture}: expected reconstructed CHTML evidence`);
			expect(
				failedRecords > 0,
				`${fixture}: expected a failed record for the unrendered mjx-lazy formula`,
			);
			break;
		case 'math--wikipedia-mathml.html':
		case 'math--equation-table-mathml.html':
		case 'math--temml.html':
			expect(recovered > 0, `${fixture}: expected native MathML evidence`);
			break;
		case 'math--latex-image-services.html':
		case 'math--small-equation-image.html':
			expect(recovered > 0, `${fixture}: expected image LaTeX evidence`);
			break;
		case 'math--mathjax-tex-scripts.html':
			expect(recovered > 0, `${fixture}: expected TeX script evidence`);
			break;
		case 'math--raw-latex.html':
			// Raw $...$ text is wrapped by the pipeline before handlers run;
			// the reader may legitimately find nothing here.
			break;
		default:
			expect(recovered > 0, `${fixture}: expected at least one recoverable formula`);
	}

	console.log(
		`${fixture}: candidates=${candidates.length} recovered=${recovered} failed=${failedRecords} hidden=${hiddenEvidence}`,
	);
}

// Fail-closed checks on adversarial input.
const badInputs: readonly unknown[] = [null, undefined, 42, 'math', {}, { nodeKind: 'text' }];
for (const bad of badInputs) {
	let result;
	try {
		result = readMathEvidence(bad);
	} catch (err) {
		failures += 1;
		console.error(`  FAIL: reader threw on adversarial input: ${String(err)}`);
		continue;
	}
	expect(!result.ok && result.error.code === 'not-an-element', 'adversarial input rejected');
}

console.log(
	`\nselfcheck: fixtures=${fixtures.length} checks=${checked} failures=${failures}`,
);
if (failures > 0 || readerErrorsCount() > 0) {
	process.exitCode = 1;
}

function readerErrorsCount(): number {
	return failures;
}
