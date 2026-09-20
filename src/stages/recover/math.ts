/**
 * RFC-4402 Story C — production wiring for the math family switch.
 *
 * Runs the unified `math.recover` handler (Story B) over the working content
 * subtree through an RFC-4201 `DomAdapter` implemented on top of the standard
 * DOM `Document` interface — no concrete linkedom/JSDOM import, no host
 * globals, no exporter dependency. This replaces the legacy math branches
 * that used to live in `standardizeElements` (`mathRules`, the LaTeX image
 * conversion and the LaTeXML equation-table rewrite).
 *
 * Ordering contract (mirrors the handler's documented requirement): math
 * recovery runs in the `recover` stage, *before* hidden-element removal, so
 * hidden semantic copies (`.katex-mathml`, `mjx-assistive-mml`,
 * `.MJX_Assistive_MathML`) are read while they still exist. Raw `$...$` /
 * `$$...$$` delimiter wrapping still feeds the handler: it runs first here
 * because the handler — not `standardizeElements` — now owns the resulting
 * `<math data-latex>` elements.
 *
 * Fail-closed: any adapter-level rejection aborts the whole recovery pass
 * with the original subtree untouched (mutations already applied by earlier
 * candidate runs stay; the handler itself is total and never throws). The
 * handler's audit records (diagnostics/provenance) are consumed by the
 * Profile/diagnostics stages, not by the legacy DOM pipeline.
 */

import { wrapRawLatexDelimiters } from '../../elements/math.base';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext
} from '../../handlers/contracts';
import { mathRecoverHandler } from '../../handlers/math/recover-handler';

// ---------------------------------------------------------------------------
// Standard-DOM RFC-4201 adapter
// ---------------------------------------------------------------------------

/**
 * Live view over a standard DOM `Element` implementing the narrow RFC-4201
 * `DomElement` port. Snapshots are computed lazily and cached per mutation
 * version: all writes go through this adapter, so bumping the version on
 * every mutation keeps every view's `attributes`/`childNodes` snapshot
 * coherent without ever handing out a live collection.
 */
class DomElementView implements DomElement {
	readonly nodeKind = 'element' as const;

	private attributesSnapshot: Readonly<Record<string, string>> | undefined;
	private childNodesSnapshot: readonly DomNode[] | undefined;
	private textContentSnapshot: string | undefined;

	constructor(
		private readonly owner: StandardDomAdapter,
		readonly real: Element
	) {}

	get tagName(): string {
		return this.real.tagName.toLowerCase();
	}

	get attributes(): Readonly<Record<string, string>> {
		if (this.attributesSnapshot === undefined || this.owner.isStale(this)) {
			const record: Record<string, string> = {};
			for (const attr of Array.from(this.real.attributes)) {
				record[attr.name] = attr.value;
			}
			this.attributesSnapshot = record;
			this.owner.markFresh(this);
		}
		return this.attributesSnapshot;
	}

	get childNodes(): readonly DomNode[] {
		if (this.childNodesSnapshot === undefined || this.owner.isStale(this)) {
			const nodes: DomNode[] = [];
			for (const child of Array.from(this.real.childNodes)) {
				const adapted = this.owner.adaptNode(child);
				if (adapted !== undefined) nodes.push(adapted);
			}
			this.childNodesSnapshot = nodes;
			this.owner.markFresh(this);
		}
		return this.childNodesSnapshot;
	}

	get parent(): DomElement | null {
		const parentElement = this.real.parentElement;
		return parentElement === null ? null : this.owner.view(parentElement);
	}

	get textContent(): string {
		if (this.textContentSnapshot === undefined || this.owner.isStale(this)) {
			this.textContentSnapshot = this.real.textContent ?? '';
			this.owner.markFresh(this);
		}
		return this.textContentSnapshot;
	}

	/** Invalidate lazily-cached snapshots after an adapter mutation. */
	invalidate(): void {
		this.attributesSnapshot = undefined;
		this.childNodesSnapshot = undefined;
		this.textContentSnapshot = undefined;
	}
}

/** Read-only view over a standard DOM textual node. */
class DomTextualNodeView implements DomTextualNode {
	readonly nodeKind: 'text' | 'cdata-section' | 'comment';

	constructor(readonly real: Node) {
		this.nodeKind =
			real.nodeType === 4 ? 'cdata-section' : real.nodeType === 8 ? 'comment' : 'text';
	}

	get text(): string {
		return this.real.nodeValue ?? '';
	}
}

const NODE_TYPE_TEXT = 3;
const NODE_TYPE_CDATA = 4;
const NODE_TYPE_COMMENT = 8;
const NODE_TYPE_ELEMENT = 1;

/**
 * RFC-4201 adapter over a standard DOM `Document`. Element and text nodes are
 * wrapped in lightweight views (memoized per element). Security-sensitive
 * screening at this boundary: `on*` attribute names are rejected, as are
 * script-executing URL values in `src`/`href` positions.
 */
class StandardDomAdapter implements DomAdapter {
	private readonly views = new WeakMap<Element, DomElementView>();
	private readonly stale = new WeakSet<DomElementView>();
	private readonly created = new WeakMap<Node, DomTextualNode>();
	private readonly textReal = new WeakMap<DomTextualNode, Node>();

	constructor(private readonly doc: Document) {}

	view(element: Element): DomElement {
		const existing = this.views.get(element);
		if (existing !== undefined) return existing;
		const created = new DomElementView(this, element);
		this.views.set(element, created);
		return created;
	}

	adaptNode(node: Node): DomNode | undefined {
		if (node.nodeType === NODE_TYPE_ELEMENT) {
			const element = node as Element;
			return this.view(element);
		}
		if (
			node.nodeType === NODE_TYPE_TEXT ||
			node.nodeType === NODE_TYPE_CDATA ||
			node.nodeType === NODE_TYPE_COMMENT
		) {
			return this.textual(node);
		}
		return undefined;
	}

	private textual(node: Node): DomTextualNode {
		const existing = this.created.get(node);
		if (existing !== undefined) return existing;
		const created: DomTextualNode = new DomTextualNodeView(node);
		this.created.set(node, created);
		this.textReal.set(created, node);
		return created;
	}

	isStale(view: DomElementView): boolean {
		return this.stale.has(view);
	}

	markFresh(view: DomElementView): void {
		this.stale.delete(view);
	}

	private invalidateTree(node: Node): void {
		const view = this.views.get(node as Element);
		if (view !== undefined) {
			view.invalidate();
			this.stale.delete(view);
		}
		for (const child of Array.from(node.childNodes)) {
			this.invalidateTree(child);
		}
	}

	createElement(tagName: string): DomElement {
		const element = this.doc.createElement(tagName);
		return this.view(element);
	}

	createTextNode(text: string): DomTextualNode {
		return this.textual(this.doc.createTextNode(text));
	}

	appendChild(parent: DomElement, child: DomNode): DomNode {
		const parentReal = this.realElement(parent);
		parentReal.appendChild(this.realNode(child));
		this.invalidateTree(parentReal);
		return child;
	}

	insertBefore(parent: DomElement, child: DomNode, reference: DomNode | null): DomNode {
		const parentReal = this.realElement(parent);
		parentReal.insertBefore(this.realNode(child), reference === null ? null : this.realNode(reference));
		this.invalidateTree(parentReal);
		return child;
	}

	removeChild(parent: DomElement, child: DomNode): DomNode {
		const parentReal = this.realElement(parent);
		parentReal.removeChild(this.realNode(child));
		this.invalidateTree(parentReal);
		return child;
	}

	replaceChild(parent: DomElement, newChild: DomNode, oldChild: DomNode): DomNode {
		const parentReal = this.realElement(parent);
		parentReal.replaceChild(this.realNode(newChild), this.realNode(oldChild));
		this.invalidateTree(parentReal);
		return newChild;
	}

	setAttribute(element: DomElement, name: string, value: string): void {
		if (name.startsWith('on')) {
			throw new Error(`math recover adapter rejected event handler attribute '${name}'`);
		}
		if (
			(name === 'src' || name === 'href') &&
			/^\s*(javascript|blob):/i.test(value)
		) {
			throw new Error(`math recover adapter rejected dangerous URL in '${name}'`);
		}
		const real = this.realElement(element);
		real.setAttribute(name, value);
		this.invalidateTree(real);
	}

	removeAttribute(element: DomElement, name: string): void {
		const real = this.realElement(element);
		real.removeAttribute(name);
		this.invalidateTree(real);
	}

	private realElement(element: DomElement): Element {
		if (element instanceof DomElementView) return element.real;
		throw new Error('math recover adapter received a foreign element view');
	}

	private realNode(node: DomNode): Node {
		if (node instanceof DomElementView) return node.real;
		if (node.nodeKind !== 'element') {
			const real = this.textReal.get(node);
			if (real !== undefined) return real;
		}
		throw new Error('math recover adapter received a foreign node view');
	}
}

// ---------------------------------------------------------------------------
// Recovery pass
// ---------------------------------------------------------------------------

/** Result of one math recovery pass over the working subtree. */
export interface MathRecoveryStats {
	/** Candidates the handler reported as applied or fallback-marked. */
	readonly processedCount: number;
}

/**
 * Run the Story C math recovery pass over `root`:
 *
 * 1. wrap raw `$...$` / `$$...$$` / `\[...\]` / `\(...\)` delimiters in
 *    `<math data-latex>` elements (unchanged legacy helper, moved here from
 *    `standardizeElements` so the handler owns the whole math family);
 * 2. walk the subtree in document order and hand every element that
 *    `applies` to the unified `math.recover` handler;
 * 3. skip elements that earlier candidate runs already detached, and skip
 *    `pre`/`code`/`script`-container subtrees the handler never owns.
 *
 * Mutations happen in place on the working clone; nothing is returned except
 * counters for profiling/debug.
 */
export function recoverMathFamily(root: Element, doc: Document): MathRecoveryStats {
	// Wrap raw delimiters first: the resulting <math data-latex> elements are
	// ordinary candidates for the handler below.
	wrapRawLatexDelimiters(root, doc);

	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

	// `querySelectorAll('*')` excludes the root itself, so seed the walk with
	// the root: a working-content root that is itself a math/img candidate
	// (e.g. a content element that *is* the sole formula container) must be
	// handed to the handler too.
	const candidates: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover math inside protected verbatim containers.
		if (candidate.closest('pre, code, template')) continue;

		const view = adapter.view(candidate);
		if (!mathRecoverHandler.applies(view, context)) continue;

		const result = mathRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	return { processedCount };
}
