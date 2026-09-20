/**
 * RFC-2103 Story B — shadow DOM preparation pass.
 *
 * Flattens shadow content into the working document so later pipeline stages
 * only see a single light-DOM tree:
 *
 * 1. Imperative open shadow roots attached to source elements are injected
 *    into the positionally corresponding working element. `cloneNode` does
 *    not copy shadow roots, so the content is read from `source` and written
 *    into `working`. This runs before hoisting, while `working` is still a
 *    structural clone of `source`, so the element indices still match.
 * 2. Declarative shadow roots (`<template shadowrootmode|shadowroot="open|closed">`)
 *    are hoisted: their content moves up to the template's parent, then the
 *    template element is removed.
 *
 * The two trees are paired by document-order index over
 * `querySelectorAll('*')` at document level. The source list never contains
 * declarative shadow template descendants (linkedom and JSDOM both report
 * the template element itself but not its content), but `cloneDocument`
 * mirrors isolated template contents into regular template children on
 * JSDOM, so the working list drops elements nested inside declarative
 * shadow templates while keeping the template element itself. The
 * injection runs before any hoisting mutates the working tree, so both
 * lists have identical shape and shadow hosts line up 1:1 with their
 * source counterparts. Document-level queries are used deliberately: on
 * linkedom, child-level tree reads on the source (e.g. `body.children` or
 * `body.querySelectorAll`) lazily add a `<head>` to the document, which
 * would violate the source-immutability contract.
 *
 * `source` is only read, never mutated. The pass is idempotent: the closure
 * remembers every working document it has already flattened (a `WeakSet`),
 * and a re-run on the same tree returns immediately instead of re-mapping
 * imperative shadow content onto post-hoist element indices.
 *
 * Module constraints:
 * - No concrete DOM imports (no linkedom/JSDOM) and no host globals
 *   (`window`, `document`, `DOMParser`); both documents are injected.
 * - No global or module-level mutable state; each call is self-contained.
 */

import { parseHTML, transferContent } from '../../../utils/dom';
import type { PreparationPass } from './runner';

/** Matches both spellings of the declarative shadow root attribute. */
const DECLARATIVE_SHADOW_SELECTOR = 'template[shadowrootmode], template[shadowroot]';

/** Bounds nested hoists: hoisted content may itself contain declarative roots. */
const MAX_HOIST_DEPTH = 10;

/**
 * Create the shadow DOM preparation pass for one read.
 *
 * `source` is the caller-owned input document, never mutated; each `run`
 * receives a working document (typically a fresh clone) and flattens the
 * shadow content of `source` into it.
 */
export function createShadowDomPass(source: Document): PreparationPass {
	// Working documents already flattened by this pass. A re-run must not
	// re-map imperative shadow content: after hoisting, the working element
	// indices no longer pair with the source list and the injection would
	// clobber the hoisted declarative content.
	const processedWorking = new WeakSet<Document>();
	return Object.freeze({
		id: 'shadow-dom',
		order: 10,
		idempotent: true,
		run: (working: Document): void => {
			if (processedWorking.has(working)) return;
			processedWorking.add(working);
			// Inject first: `working` is still an index-aligned clone of
			// `source`, then hoist the declarative templates away.
			injectImperativeShadowRoots(source, working);
			hoistDeclarativeShadowRoots(working);
		}
	});
}

/**
 * Move declarative shadow root content up to the template's parent, then
 * remove the template. Loops to a bounded depth so templates nested inside
 * hoisted content resolve within a single run.
 */
function hoistDeclarativeShadowRoots(working: Document): void {
	for (let depth = 0; depth < MAX_HOIST_DEPTH; depth++) {
		const templates = Array.from(working.querySelectorAll(DECLARATIVE_SHADOW_SELECTOR)).filter(
			isOpenOrClosedDeclarativeRoot
		);
		if (templates.length === 0) return;

		for (const template of templates) {
			const parent = template.parentElement;
			if (parent === null) {
				template.remove();
				continue;
			}
			// JSDOM/browsers isolate the template's children in the content
			// fragment; linkedom keeps them as regular element children.
			const source: Node = declarativeRootContent(template);
			while (source.firstChild) {
				parent.insertBefore(source.firstChild, template);
			}
			template.remove();
		}
	}
}

/**
 * Only roots declared `open` or `closed` are shadow roots; any other value
 * (a typo or a non-shadow marker) leaves the template inert, as in browsers.
 */
function isOpenOrClosedDeclarativeRoot(template: Element): boolean {
	const mode = (
		template.getAttribute('shadowrootmode')
		?? template.getAttribute('shadowroot')
		?? ''
	).toLowerCase();
	return mode === 'open' || mode === 'closed';
}

/** The node whose children are the declarative root's content. */
function declarativeRootContent(template: Element): Node {
	const content = 'content' in template ? (template as HTMLTemplateElement).content : null;
	return content && content.firstChild !== null ? content : template;
}

/**
 * Write each source element's open shadow root content into the
 * positionally corresponding working element.
 *
 * Pairing is by document-order index over document-level
 * `querySelectorAll('*')`. The
 * source list is stable (source is never mutated), and the working list is
 * snapshotted before any hoisting and drops declarative shadow template
 * descendants (mirrored into regular children by the clone), so both
 * observe the same nodes. Shadow roots
 * are not cloned by `cloneNode`, so a working element that lost its content
 * is refilled from the source. Working elements that already hold the shadow
 * content verbatim (a previous run of this pass on an untracked tree) are
 * skipped, and out-of-range indices are dropped.
 */
function injectImperativeShadowRoots(source: Document, working: Document): void {
	// Document-level (not `body`-level) queries keep the source pristine on
	// linkedom; see the module header. Both documents share the same
	// head/body structure (working is a clone), so the pairing is exact.
	const sourceElements = Array.from(source.querySelectorAll('*'));
	const workingElements = collectPairingElements(working);

	for (let index = 0; index < sourceElements.length; index++) {
		const sourceElement = sourceElements[index];
		const workingElement = workingElements[index];
		if (sourceElement === undefined || workingElement === undefined) continue;

		// `shadowRoot` exposes open roots only; closed roots stay out of reach.
		const shadowRoot = sourceElement.shadowRoot;
		if (shadowRoot === null) continue;

		const shadowHtml = shadowRoot.innerHTML;
		if (shadowHtml === '') continue;
		// Already flattened by a previous run of this pass.
		if (workingElement.innerHTML === shadowHtml) continue;

		const fragment = parseHTML(working, shadowHtml);
		// Shadow content replaces the host's light content, mirroring how a
		// shadow root overrides it in the browser.
		transferContent(fragment, workingElement);
	}
}

/**
 * Snapshot the working-tree elements that pair one-to-one with the source
 * list.
 *
 * `cloneDocument` mirrors isolated template contents into regular template
 * children on JSDOM, so a raw `querySelectorAll('*')` on the working tree
 * also reports declarative shadow templates' descendants — nodes the source
 * list never contains on any backend. Unfiltered, every element after such
 * a template would shift by one index per template and imperative hosts
 * would pair with the wrong working element. Elements strictly inside an
 * open/closed declarative shadow template are dropped while the template
 * element itself is kept; the hoist step that follows re-attaches the
 * content, so nothing is lost.
 */
function collectPairingElements(working: Document): Element[] {
	const elements = Array.from(working.querySelectorAll('*'));
	const declarativeTemplates = new Set(
		Array.from(working.querySelectorAll(DECLARATIVE_SHADOW_SELECTOR)).filter(
			isOpenOrClosedDeclarativeRoot
		)
	);
	if (declarativeTemplates.size === 0) return elements;
	return elements.filter((element) => !isInsideDeclarativeTemplate(element, declarativeTemplates));
}

/** True when a strict ancestor of `element` is a declarative shadow template. */
function isInsideDeclarativeTemplate(element: Element, declarativeTemplates: ReadonlySet<Element>): boolean {
	for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
		if (declarativeTemplates.has(ancestor)) return true;
	}
	return false;
}
