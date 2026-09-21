/* Shared RFC-4201 `DomAdapter` implementation over the standard DOM
 * `Document`/`Element`/`Node` interfaces (no concrete linkedom/JSDOM import,
 * no host globals). Extracted during RFC-4403 Story C so the math and code
 * recover passes share one adapter; behavior is unchanged from the original
 * RFC-4402 Story C implementation in `math.ts`.
 */

import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode
} from '../../handlers/contracts';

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
export class StandardDomAdapter implements DomAdapter {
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
