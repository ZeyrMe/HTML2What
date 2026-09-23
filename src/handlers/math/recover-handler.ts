/**
 * RFC-4402 Story B — unified math recover handler.
 *
 * One `recover`-stage handler for the whole math family (KaTeX, MathJax 2/3,
 * native MathML, Temml, image formulas). It reuses the Story A evidence
 * reader (`evidence-reader.ts`) for all semantic detection and rebuilds each
 * math candidate into a single, deduplicated, engine-internal marker element
 * carrying the recovered source payload.
 *
 * Scope guards:
 * - `applies` is read-only and cheap: it inspects only the candidate's own
 *   attribute/class snapshot (via `looksLikeMathElement`) plus the recovery
 *   marker, performs no traversal, and never touches `context.adapter`.
 * - `run` reads and writes only through the injected `context.adapter`
 *   (RFC-4201 ABI); it never touches concrete DOM classes, host globals,
 *   linkedom/JSDOM, exporters, or Markdown. Backend-agnostic by
 *   construction.
 * - Auditable outcomes: every `applied`/`failed` run returns provenance
 *   with the exact/reconstructed/failed status; failure paths map to the
 *   existing closed catalog (`PIPELINE_RECOVER_FAILED` for reader/handler
 *   failures, `NORMALIZE_MATH_CONVERSION_FAILED` with scoped `direction`
 *   for retained fallbacks). Math-shaped elements with no recoverable source are never dropped
 *   silently — the element is kept, protected, and marked as a fallback.
 * - Idempotent: recovered elements carry `data-defuddle-math` and are
 *   skipped by `applies` on re-runs, so repeated execution never duplicates
 *   formulas.
 * - Not exported from the public entries (`src/node.ts` / `src/browser.ts`); engine-internal
 *   until Story C switches the math family.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DiagnosticRecord } from "../../diagnostics/catalog";
import type { ProvenanceInput } from "../../diagnostics/provenance";
import type {
	DomAdapter,
	DomElement,
	DomNode,
	HandlerDefinition,
	HandlerProtectionMarker,
	HandlerResult,
} from "../contracts";
import { looksLikeMathElement, readMathEvidence } from "./evidence-reader";
import type { MathRepresentation } from "./evidence-contracts";

// ---------------------------------------------------------------------------
// Engine-internal recovery marker attributes (Story C canonicalizer input)
// ---------------------------------------------------------------------------

/**
 * State attribute marking an element already processed by this handler.
 * Closed values: `recovered` (semantic payload restored), `fallback-image`
 * (image formula kept as-is), `failed` (visual copy kept, nothing
 * recoverable). Presence of the attribute makes `applies` return `false`,
 * which is what makes repeated runs idempotent.
 */
export const MATH_STATE_ATTR = "data-defuddle-math";

/** Source kind of the recovered payload: `exact` | `reconstructed`. */
export const MATH_SOURCE_ATTR = "data-defuddle-math-source";
/** Payload format: `latex` | `mathml`. */
export const MATH_FORMAT_ATTR = "data-defuddle-math-format";
/** Resolved display mode: `inline` | `block`. */
export const MATH_DISPLAY_ATTR = "data-defuddle-math-display";
/** Engine attribution: katex | mathjax-v2 | mathjax-v3 | mathml | image | unknown. */
export const MATH_ENGINE_ATTR = "data-defuddle-math-engine";

/** Max nodes scanned by the failed-path descendant guard. */
const MAX_DESCENDANT_GUARD_NODES = 2000;

/** Bounded payload preview length for provenance evidence summaries. */
const EVIDENCE_PREVIEW_LENGTH = 200;

// ---------------------------------------------------------------------------
// Small structural helpers
// ---------------------------------------------------------------------------

function asElement(node: DomNode): DomElement | undefined {
	return node.nodeKind === "element" ? node : undefined;
}

/** Whether `root` or a descendant already carries the recovery marker. */
function containsMarkedElement(root: DomElement): boolean {
	const stack: DomElement[] = [root];
	let visited = 0;
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		visited += 1;
		if (visited > MAX_DESCENDANT_GUARD_NODES) return true;
		if (current.attributes[MATH_STATE_ATTR] !== undefined) return true;
		for (const child of current.childNodes) {
			const childElement = asElement(child);
			if (childElement !== undefined) stack.push(childElement);
		}
	}
	return false;
}

/**
 * Find the sibling MathJax TeX script carrying the same payload. Recovered
 * rendered output and its original TeX script are duplicates by
 * construction, so the script must be removed alongside the render copy.
 */
function findSiblingTexScript(
	node: DomElement,
	payload: string,
): DomElement | undefined {
	const parent = node.parent;
	if (parent === null) return undefined;
	for (const child of parent.childNodes) {
		const childElement = asElement(child);
		if (childElement === undefined || childElement === node) continue;
		if (childElement.tagName !== "script") continue;
		const type = childElement.attributes["type"];
		if (type === undefined || !type.startsWith("math/tex")) continue;
		if (childElement.textContent.trim() === payload) return childElement;
	}
	return undefined;
}

/**
 * Diagnostics stay inside the existing closed catalog set:
 * - reader/handler failure → `PIPELINE_RECOVER_FAILED` (recover stage);
 * - unrecoverable math with a retained fallback →
 *   `NORMALIZE_MATH_CONVERSION_FAILED` with a scoped `direction` value
 *   (`math-recover:image-fallback` / `math-recover:kept-visual`), whose
 *   definition ("conversion failed; the original form was kept") is exactly
 *   the fallback semantics. Successful recoveries are audited through
 *   provenance + protection markers (clean applied runs carry no diagnostic).
 */
function recoverFailedDiagnostic(causeKind: string): DiagnosticRecord {
	return { code: "PIPELINE_RECOVER_FAILED", details: { causeKind } };
}

function mathFallbackDiagnostic(
	direction: "math-recover:image-fallback" | "math-recover:kept-visual",
): DiagnosticRecord {
	return { code: "NORMALIZE_MATH_CONVERSION_FAILED", details: { direction } };
}

function provenanceEvidence(payload: string): ProvenanceInput["evidence"] {
	const summary = payload.slice(0, EVIDENCE_PREVIEW_LENGTH);
	return [
		{
			kind: "handler-output",
			summary: summary.length === 0 ? "(empty payload)" : summary,
			truncated: payload.length > EVIDENCE_PREVIEW_LENGTH,
		},
	];
}

/** Mark an element (kept in place) with the given recovery state. */
function markElement(
	adapter: DomAdapter,
	element: DomElement,
	state: string,
	engine: string,
	extra?: {
		readonly source?: string;
		readonly format?: string;
		readonly display?: string;
	},
): void {
	adapter.setAttribute(element, MATH_STATE_ATTR, state);
	adapter.setAttribute(element, MATH_ENGINE_ATTR, engine);
	if (extra?.source !== undefined)
		adapter.setAttribute(element, MATH_SOURCE_ATTR, extra.source);
	if (extra?.format !== undefined)
		adapter.setAttribute(element, MATH_FORMAT_ATTR, extra.format);
	if (extra?.display !== undefined)
		adapter.setAttribute(element, MATH_DISPLAY_ATTR, extra.display);
}

/** Cheap pattern for LaTeX rendering-service `src` URLs on images. */
const MATH_IMAGE_SRC_RE = /[?&](latex|tex|chl|eq|math)=|%5[Cc]|\/svg\.image\?/i;

/** Cheap pattern for LaTeX-ish `alt` text on images. */
const MATH_IMAGE_ALT_RE = /\\[a-zA-Z]{2,}/;

/** Whether an `<img>` locally looks like a formula image. */
function isMathImageCandidate(node: DomElement): boolean {
	if (node.tagName !== "img") return false;
	const src = node.attributes["src"];
	if (src !== undefined && MATH_IMAGE_SRC_RE.test(src)) return true;
	const alt = node.attributes["alt"];
	if (alt !== undefined && MATH_IMAGE_ALT_RE.test(alt)) return true;
	return false;
}

// ---------------------------------------------------------------------------
// Recovery helpers
// ---------------------------------------------------------------------------

/**
 * Resolve the display mode to a definite inline/block value. Container
 * semantics and explicit markers were already weighed by the reader; an
 * unresolved `unknown` defaults to `inline` (the DOM default for math
 * elements) so downstream consumers always see a closed value.
 */
function resolveDisplay(
	representation: MathRepresentation,
): "inline" | "block" {
	if (representation.display === "block") return "block";
	if (
		representation.format === "mathml" &&
		/display\s*=\s*"block"/.test(representation.payload)
	) {
		return "block";
	}
	if (
		representation.format === "latex" &&
		/^\\\[/.test(representation.payload.trim())
	) {
		return "block";
	}
	return "inline";
}

/**
 * Rebuild the candidate as one marker element carrying the primary payload.
 * All other representations of the same formula inside the candidate — the
 * rendered visual copy, the hidden assistive MathML, the KaTeX annotation —
 * are duplicates by construction (reader `groupKey`/`duplicateGroupKeys`)
 * and disappear with the replaced subtree, so exactly one semantic formula
 * survives.
 */
function replaceWithRecovered(
	adapter: DomAdapter,
	node: DomElement,
	primary: MathRepresentation,
	engine: string,
	display: "inline" | "block",
): DomElement {
	const format = primary.format === "mathml" ? "mathml" : "latex";
	const parent = node.parent;

	if (parent === null) {
		// The candidate is the working subtree root: strip its children to
		// the recovered payload and mark it in place.
		for (const child of node.childNodes) {
			adapter.removeChild(node, child);
		}
		markElement(adapter, node, "recovered", engine, {
			source: primary.sourceKind,
			format,
			display,
		});
		if (primary.payload !== "")
			adapter.appendChild(node, adapter.createTextNode(primary.payload));
		return node;
	}

	const recovered = adapter.createElement(
		display === "block" ? "div" : "span",
	);
	markElement(adapter, recovered, "recovered", engine, {
		source: primary.sourceKind,
		format,
		display,
	});
	if (primary.payload !== "")
		adapter.appendChild(recovered, adapter.createTextNode(primary.payload));

	// A sibling TeX script with the same payload is the same formula's
	// other copy — remove it too so one recovery never yields two formulas.
	// The lookup must happen before the candidate is detached, otherwise
	// its parent link is gone and no siblings can be found.
	let siblingScript: DomElement | undefined;
	if (primary.kind === "mathjax-tex-script") {
		siblingScript = findSiblingTexScript(node, primary.payload);
	}

	adapter.insertBefore(parent, recovered, node);
	adapter.removeChild(parent, node);

	if (siblingScript !== undefined) {
		const scriptParent = siblingScript.parent;
		if (scriptParent !== null)
			adapter.removeChild(scriptParent, siblingScript);
	}

	return recovered;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

/**
 * The unified math recover handler. Pipeline order note: it must run before
 * hidden-element removal so hidden semantic copies are read while they still
 * exist; the returned protection markers (`verbatim`) keep the recovered
 * payload from later removal steps.
 */
export const mathRecoverHandler: HandlerDefinition = {
	id: "math.recover",
	version: "0.1.0",
	stage: "recover",
	applies(node): boolean {
		// Cheap and read-only: only the element's own attribute snapshot.
		// The marker check makes repeated runs idempotent.
		if (node.attributes[MATH_STATE_ATTR] !== undefined) return false;
		return looksLikeMathElement(node) || isMathImageCandidate(node);
	},
	run(node, context): HandlerResult {
		try {
			// Idempotency guard for run-after-run on the same element.
			if (node.attributes[MATH_STATE_ATTR] !== undefined) {
				return {
					changed: false,
					status: "skipped",
					diagnostics: [],
					provenance: [],
				};
			}

			const readResult = readMathEvidence(node);
			if (!readResult.ok) {
				// Reader failure (oversized subtree): fail closed with the
				// closed-set recover-failure diagnostic; element kept.
				const provenance: ProvenanceInput = {
					source: "dom",
					stage: "recover",
					status: "failed",
					handlerId: mathRecoverHandler.id,
					evidence: [
						{
							kind: "handler-output",
							summary: readResult.error.code,
							truncated: false,
						},
					],
				};
				return {
					changed: false,
					status: "failed",
					diagnostics: [
						recoverFailedDiagnostic(
							`math-evidence-${readResult.error.code}`,
						),
					],
					provenance: [provenance],
					protectedElements: [{ element: node, reason: "verbatim" }],
				};
			}

			const evidence = readResult.value;
			const primary = evidence.representations[evidence.primaryIndex];

			if (primary === undefined || evidence.sourceKind === "failed") {
				// Math-shaped but unrecoverable. If a descendant was already
				// recovered (inner element handled first), there is nothing
				// left to do — skip instead of misreporting a failure.
				if (containsMarkedElement(node)) {
					return {
						changed: false,
						status: "skipped",
						diagnostics: [],
						provenance: [],
					};
				}

				// Fallback semantics: image formulas keep the image; visual
				// render copies (mjx-lazy, empty SVG) are kept and protected
				// so later removal steps decide — but the failure is audited.
				const isImage =
					node.tagName === "img" || evidence.engine === "image";
				markElement(
					context.adapter,
					node,
					isImage ? "fallback-image" : "failed",
					evidence.engine,
				);

				const provenance: ProvenanceInput = {
					source: "dom",
					stage: "recover",
					status: "failed",
					handlerId: mathRecoverHandler.id,
					evidence: [
						{
							kind: "handler-output",
							summary: `no recoverable source (engine=${evidence.engine})`,
							truncated: false,
						},
					],
				};
				return {
					changed: true,
					status: "applied",
					diagnostics: [
						mathFallbackDiagnostic(
							isImage
								? "math-recover:image-fallback"
								: "math-recover:kept-visual",
						),
					],
					provenance: [provenance],
					protectedElements: [{ element: node, reason: "verbatim" }],
				};
			}

			// Success: rebuild the candidate around the primary payload.
			const display = resolveDisplay(primary);
			const recovered = replaceWithRecovered(
				context.adapter,
				node,
				primary,
				evidence.engine,
				display,
			);
			const protectedElements: readonly HandlerProtectionMarker[] = [
				{ element: recovered, reason: "verbatim" },
			];
			// Clean applied recovery: audited via provenance + protection
			// markers; no diagnostic (closed catalog has no math-success code).
			const provenance: ProvenanceInput = {
				source: "dom",
				stage: "recover",
				status: primary.sourceKind,
				handlerId: mathRecoverHandler.id,
				evidence: provenanceEvidence(primary.payload),
			};
			return {
				changed: true,
				status: "applied",
				diagnostics: [],
				provenance: [provenance],
				protectedElements,
			};
		} catch {
			// Total handler: recoverable conditions never throw.
			return {
				changed: false,
				status: "failed",
				diagnostics: [recoverFailedDiagnostic("math-handler-threw")],
				provenance: [
					{
						source: "dom",
						stage: "recover",
						status: "failed",
						handlerId: mathRecoverHandler.id,
					},
				],
			};
		}
	},
};
