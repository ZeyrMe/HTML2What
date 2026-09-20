/**
 * RFC-4402 Story B — math recover handler self-check (dev harness).
 *
 * Not part of the runtime bundle or the Vitest suites (Story B's contract
 * tests live in tests/contract/math-handler.test.ts). This script wires the
 * handler to a plain-object structural DOM plus an RFC-4201 DomAdapter and
 * exercises it against every math fixture, checking:
 *
 *  1. totality — `applies`/`run` never throw on any fixture element;
 *  2. idempotency — a full second pass applies nowhere and produces no
 *     additional recovered formulas;
 *  3. dedupe — a KaTeX/MathJax candidate collapses to exactly one semantic
 *     marker element (no residual .katex-mathml / assistive copies);
 *  4. display — every recovered marker carries a definite inline|block;
 *  5. fallback — unrecoverable image formulas keep the <img> with the
 *     `fallback-image` marker (never silently dropped);
 *  6. auditability — every run returns a provenance input with
 *     exact|reconstructed|failed status plus a `verbatim` protection marker,
 *     and failure paths map to closed-set catalog diagnostics
 *     (PIPELINE_RECOVER_FAILED / NORMALIZE_MATH_CONVERSION_FAILED).
 *
 * Usage: node scripts/selfcheck-math-handler.ts
 */

import fs from "node:fs";
import path from "node:path";
import { parseHTML } from "linkedom";
import {
	MATH_STATE_ATTR,
	mathRecoverHandler,
} from "../src/handlers/math/recover-handler.ts";
import { validateDiagnosticDetails } from "../src/diagnostics/catalog.ts";
import type {
	DomAdapter,
	DomElement,
	DomTextualNode,
	DomNode,
	HandlerContext,
} from "../src/handlers/contracts.ts";

// ---------------------------------------------------------------------------
// Plain-object structural DOM + adapter (mutable, handler-facing)
// ---------------------------------------------------------------------------

interface MutableElement {
	nodeKind: "element";
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: DomElement | null;
	textContent: string;
}

const adapter: DomAdapter = {
	createElement(tagName) {
		return {
			nodeKind: "element",
			tagName,
			attributes: {},
			childNodes: [],
			parent: null,
			textContent: "",
		};
	},
	createTextNode(text) {
		return { nodeKind: "text", text };
	},
	appendChild(parent, child) {
		(parent as MutableElement).childNodes.push(child);
		if (child.nodeKind === "element") {
			(child as MutableElement).parent = parent as DomElement;
		}
		return child;
	},
	insertBefore(parent, child, reference) {
		const holder = parent as MutableElement;
		const index =
			reference === null
				? holder.childNodes.length
				: holder.childNodes.indexOf(reference);
		holder.childNodes.splice(
			index < 0 ? holder.childNodes.length : index,
			0,
			child,
		);
		if (child.nodeKind === "element") {
			(child as MutableElement).parent = parent as DomElement;
		}
		return child;
	},
	removeChild(parent, child) {
		const holder = parent as MutableElement;
		const index = holder.childNodes.indexOf(child);
		if (index >= 0) holder.childNodes.splice(index, 1);
		if (child.nodeKind === "element") {
			(child as MutableElement).parent = null;
		}
		return child;
	},
	replaceChild(parent, newChild, oldChild) {
		const holder = parent as MutableElement;
		const index = holder.childNodes.indexOf(oldChild);
		if (index >= 0) {
			holder.childNodes.splice(index, 1, newChild);
			if (newChild.nodeKind === "element") {
				(newChild as MutableElement).parent = parent as DomElement;
			}
		}
		return newChild;
	},
	setAttribute(element, name, value) {
		(element as MutableElement).attributes[name] = value;
	},
	removeAttribute(element, name) {
		delete (element as MutableElement).attributes[name];
	},
};

const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

function snapshot(node: unknown, parent: DomElement | null): DomNode {
	const source = node as {
		tagName?: unknown;
		attributes?: unknown;
		childNodes?: unknown;
		textContent?: unknown;
		nodeType?: unknown;
	};
	if (
		source.nodeType === 3 ||
		source.nodeType === 4 ||
		source.nodeType === 8
	) {
		const textual: DomTextualNode = {
			nodeKind:
				source.nodeType === 3
					? "text"
					: source.nodeType === 4
						? "cdata-section"
						: "comment",
			text: String(source.textContent ?? ""),
		};
		return textual;
	}
	const attributes: Record<string, string> = {};
	const attrMap = source.attributes as
		Iterable<{ name?: unknown; value?: unknown }> | undefined;
	if (attrMap && typeof attrMap[Symbol.iterator] === "function") {
		for (const attr of attrMap) {
			const name = (attr as { name?: unknown }).name;
			const value = (attr as { value?: unknown }).value;
			if (typeof name === "string" && typeof value === "string")
				attributes[name] = value;
		}
	}
	const element: MutableElement = {
		nodeKind: "element",
		tagName: String(source.tagName ?? "").toLowerCase(),
		attributes,
		childNodes: [],
		parent,
		textContent: String(source.textContent ?? ""),
	};
	const childNodes = source.childNodes as Iterable<unknown> | undefined;
	if (childNodes && typeof childNodes[Symbol.iterator] === "function") {
		for (const child of childNodes) {
			element.childNodes.push(snapshot(child, element as DomElement));
		}
	}
	return element as DomElement;
}

function portFromHtml(html: string): DomElement {
	const { document } = parseHTML(
		`<!doctype html><html><body>${html}</body></html>`,
	);
	const element = document.querySelector("body");
	if (!element) throw new Error("fixture produced no body element");
	return snapshot(element, null) as DomElement;
}

// ---------------------------------------------------------------------------
// Tree utilities over the structural port
// ---------------------------------------------------------------------------

function walk(root: DomElement, visit: (el: DomElement) => void): void {
	visit(root);
	for (const child of root.childNodes) {
		if (child.nodeKind === "element") walk(child, visit);
	}
}

function isConnected(element: DomElement, root: DomElement): boolean {
	let current: DomElement | null = element;
	while (current !== null) {
		if (current === root) return true;
		current = current.parent;
	}
	return false;
}

function serialize(root: DomNode): string {
	if (root.nodeKind !== "element") return root.text;
	const attrs = Object.keys(root.attributes)
		.sort()
		.map((name) => ` ${name}="${root.attributes[name] ?? ""}"`)
		.join("");
	const children = root.childNodes.map(serialize).join("");
	return `<${root.tagName}${attrs}>${children}</${root.tagName}>`;
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

let checks = 0;

function expect(condition: boolean, message: string): void {
	checks += 1;
	if (!condition) {
		throw new Error(`assertion failed: ${message}`);
	}
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

const fixturesDir = path.resolve(
	path.dirname(new URL(import.meta.url).pathname),
	"..",
	"tests",
	"fixtures",
);
const fixtures = fs
	.readdirSync(fixturesDir)
	.filter((name) => name.startsWith("math--"));

const summary: Array<{
	fixture: string;
	recovered: number;
	fallbacks: number;
	failed: number;
}> = [];

for (const fixture of fixtures) {
	const html = fs.readFileSync(path.join(fixturesDir, fixture), "utf8");
	const root = portFromHtml(html);

	let recovered = 0;
	let fallbacks = 0;
	let failed = 0;
	let anyApplies = false;

	// Pass 1 (and a repeated pass over the same tree must be inert).
	for (let pass = 0; pass < 2; pass += 1) {
		const elements: DomElement[] = [];
		walk(root, (el) => elements.push(el));
		for (const element of elements) {
			// Skip elements detached from the working tree by earlier
			// recoveries (the snapshot is static).
			if (!isConnected(element, root)) continue;
			const appliesBefore = mathRecoverHandler.applies(element, context);
			if (!appliesBefore) continue;
			anyApplies = true;

			const result = mathRecoverHandler.run(element, context);
			expect(
				result.status === "applied" ||
					result.status === "skipped" ||
					result.status === "failed",
				`${fixture}: closed status`,
			);
			for (const diagnostic of result.diagnostics) {
				expect(
					diagnostic.code === "PIPELINE_RECOVER_FAILED" ||
						diagnostic.code === "NORMALIZE_MATH_CONVERSION_FAILED",
					`${fixture}: closed diagnostic code ${diagnostic.code}`,
				);
				const validated = validateDiagnosticDetails(
					diagnostic.code,
					diagnostic.details,
				);
				expect(
					validated.ok,
					`${fixture}: diagnostic details match the catalog schema`,
				);
			}
			for (const provenance of result.provenance) {
				expect(
					provenance.status === "exact" ||
						provenance.status === "reconstructed" ||
						provenance.status === "failed",
					`${fixture}: closed provenance status`,
				);
				expect(
					provenance.handlerId === mathRecoverHandler.id,
					`${fixture}: provenance handlerId`,
				);
			}
			if (result.status === "applied") {
				expect(
					result.provenance.length > 0,
					`${fixture}: applied run is audited`,
				);
				expect(
					(result.protectedElements ?? []).every(
						(marker) => marker.reason === "verbatim",
					),
					`${fixture}: verbatim protection markers`,
				);
			}

			if (pass === 1) {
				// Second pass: every applied run here is a first-pass leftover
				// (e.g. a container whose inner math was recovered) that must
				// be skipped, never a new recovery.
				expect(
					result.status !== "applied",
					`${fixture}: idempotent second pass`,
				);
			}
		}
	}

	// Post-conditions over the whole recovered tree.
	const marked: DomElement[] = [];
	walk(root, (el) => {
		if (el.attributes[MATH_STATE_ATTR] !== undefined) marked.push(el);
	});

	// Outcome counts come from a post-pass scan of the final tree (successful
	// recoveries replace the candidate with a new marker element).
	for (const element of marked) {
		const state = element.attributes[MATH_STATE_ATTR];
		if (state === "recovered") recovered += 1;
		else if (state === "fallback-image") fallbacks += 1;
		else if (state === "failed") failed += 1;
	}
	for (const element of marked) {
		const display = element.attributes["data-defuddle-math-display"];
		if (element.attributes[MATH_STATE_ATTR] === "recovered") {
			expect(
				display === "inline" || display === "block",
				`${fixture}: definite display (${display ?? "none"})`,
			);
			const source = element.attributes["data-defuddle-math-source"];
			expect(
				source === "exact" || source === "reconstructed",
				`${fixture}: closed source kind`,
			);
			const format = element.attributes["data-defuddle-math-format"];
			expect(
				format === "latex" || format === "mathml",
				`${fixture}: closed format`,
			);
		}
	}
	expect(
		marked.length > 0 || !anyApplies,
		`${fixture}: at least one math outcome recorded`,
	);
	expect(
		recovered + fallbacks + failed === marked.length,
		`${fixture}: outcome counts match markers`,
	);

	// Fallback images stay <img> elements (fallback semantics preserved).
	for (const element of marked) {
		if (element.attributes[MATH_STATE_ATTR] === "fallback-image") {
			expect(
				element.tagName === "img",
				`${fixture}: fallback-image keeps the image`,
			);
		}
	}

	// No recovered subtree still contains a second formula copy: every marked
	// element's subtree contains at most one marked element (itself).
	for (const element of marked) {
		let nested = 0;
		walk(element, (el) => {
			if (el.attributes[MATH_STATE_ATTR] !== undefined) nested += 1;
		});
		expect(nested === 1, `${fixture}: no nested duplicate formula markers`);
	}

	summary.push({ fixture, recovered, fallbacks, failed });
}

// Targeted behavior checks (mirror of the Story B acceptance list).

// 1. KaTeX: one candidate → one recovered formula, hidden .katex-mathml gone.
{
	const root = portFromHtml(
		fs.readFileSync(path.join(fixturesDir, "math--katex.html"), "utf8"),
	);
	const elements: DomElement[] = [];
	walk(root, (el) => elements.push(el));
	for (const element of elements) {
		if (mathRecoverHandler.applies(element, context))
			mathRecoverHandler.run(element, context);
	}
	const output = serialize(root);
	expect(
		!output.includes("katex-mathml"),
		"katex: hidden MathML copy deduped away",
	);
	expect(
		output.includes('data-defuddle-math="recovered"'),
		"katex: recovered marker present",
	);
}

// 2. MathJax TeX scripts: rendered output recovery removes the sibling script
// copy of the same formula.
{
	const root = portFromHtml(
		fs.readFileSync(
			path.join(fixturesDir, "math--mathjax-tex-scripts.html"),
			"utf8",
		),
	);
	const elements: DomElement[] = [];
	walk(root, (el) => elements.push(el));
	for (const element of elements) {
		if (mathRecoverHandler.applies(element, context))
			mathRecoverHandler.run(element, context);
	}
	const output = serialize(root);
	const scriptCopies = (output.match(/type="math\/tex/g) ?? []).length;
	expect(
		scriptCopies === 0,
		`mathjax: sibling TeX script duplicates removed (${scriptCopies} left)`,
	);
}

// 3. Tagged equation: recovery succeeds on the tagged display formula and
// drops the visual tag copy, keeping one block formula.
{
	const root = portFromHtml(
		fs.readFileSync(
			path.join(fixturesDir, "math--mathjax-tagged-equation.html"),
			"utf8",
		),
	);
	const elements: DomElement[] = [];
	walk(root, (el) => elements.push(el));
	let sawRecovered = false;
	for (const element of elements) {
		if (mathRecoverHandler.applies(element, context)) {
			const result = mathRecoverHandler.run(element, context);
			if (result.status === "applied") sawRecovered = true;
		}
	}
	const output = serialize(root);
	expect(sawRecovered, "tagged equation: recovered");
	const blocks = (output.match(/data-defuddle-math-display="block"/g) ?? [])
		.length;
	expect(blocks >= 1, "tagged equation: definite block display");
}

// 4. Image fallback: an image formula with no recoverable source keeps the
// <img> and is audited as a failed recovery, never dropped.
{
	const html =
		'<html><body><main><p>a <img class="latex" src="https://example.com/render.png" alt=""> b</p></main></body></html>';
	const document = parseHTML(html);
	void document;
	const root = portFromHtml(html);
	const elements: DomElement[] = [];
	walk(root, (el) => elements.push(el));
	let audited = false;
	for (const element of elements) {
		if (mathRecoverHandler.applies(element, context)) {
			const result = mathRecoverHandler.run(element, context);
			if (
				result.status === "applied" &&
				result.diagnostics.some(
					(d) => d.code === "NORMALIZE_MATH_CONVERSION_FAILED",
				)
			) {
				audited = true;
				expect(
					(result.protectedElements ?? []).length > 0,
					"image fallback: protected",
				);
			}
		}
	}
	const output = serialize(root);
	expect(
		output.includes('data-defuddle-math="fallback-image"'),
		"image fallback: marker present",
	);
	expect(output.includes("<img"), "image fallback: image kept");
	expect(audited, "image fallback: failed recovery audited");
}

// 5. Adversarial input: oversized subtree fails closed without throwing.
{
	const root: MutableElement = {
		nodeKind: "element",
		tagName: "div",
		attributes: { class: "MathJax" },
		childNodes: [],
		parent: null,
		textContent: "x",
	};
	let current: MutableElement = root;
	for (let i = 0; i < 5200; i += 1) {
		const child: MutableElement = {
			nodeKind: "element",
			tagName: "span",
			attributes: {},
			childNodes: [],
			parent: current as DomElement,
			textContent: "y",
		};
		current.childNodes.push(child);
		current = child;
	}
	expect(
		mathRecoverHandler.applies(root as DomElement, context),
		"oversized: still applies cheaply",
	);
	const result = mathRecoverHandler.run(root as DomElement, context);
	expect(result.status === "failed", "oversized: fails closed");
	expect(
		result.diagnostics.some((d) => d.code === "PIPELINE_RECOVER_FAILED"),
		"oversized: audited",
	);
}

console.log("math recover handler self-check passed");
console.log(`fixtures: ${summary.length}, total assertions: ${checks}`);
for (const row of summary) {
	console.log(
		`  ${row.fixture}: recovered=${row.recovered} fallback-image=${row.fallbacks} failed=${row.failed}`,
	);
}
