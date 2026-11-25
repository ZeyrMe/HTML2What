import { parseHTML } from 'linkedom';

/**
 * Parse a document, supplying omitted document-shell elements that linkedom
 * otherwise leaves as fragments. Keep this DOM repair at the Node parser
 * boundary so extraction does not need to know which tags the source omitted.
 */
export function parseLinkedomHTML(html: string, url?: string): Document {
	const { document } = parseHTML(html);
	let root = document.documentElement;
	// Keep the source boundary's rejection of empty/annotation-only input.
	// A bare text fragment is meaningful and still needs a body below.
	if (!root && !Array.from(document.childNodes).some(node => node.nodeType === 3 && node.textContent?.trim())) {
		throw new Error('HTML has no document element or text content');
	}
	if (root?.localName !== 'html') {
		const children = Array.from(document.childNodes);
		root = document.createElement('html');
		document.appendChild(root);
		for (const child of children) {
			if (child.nodeType !== 10) root.appendChild(child);
		}
	}
	const children = Array.from(root.childNodes);
	const head = children.find(node => node.nodeType === 1 && (node as Element).localName === 'head') ?? document.createElement('head');
	const body = children.find(node => node.nodeType === 1 && (node as Element).localName === 'body');
	if (!head.parentNode) root.insertBefore(head, root.firstChild);
	if (!body || children.some(node => node !== head && node !== body && (node.nodeType === 1 || node.nodeType === 3 && node.textContent?.trim()))) {
		const content = body ?? document.createElement('body');
		const bodyNodes: Node[] = [];
		let inBody = false;
		for (const child of children) {
			if (child === head) continue;
			if (child === body) {
				inBody = true;
				// Appending all body children at this position preserves the order
				// of loose siblings before and after an explicit body.
				for (const node of Array.from(body.childNodes)) bodyNodes.push(node);
			} else if (!inBody && child.nodeType === 1 && /^(base|link|meta|title|style)$/.test((child as Element).localName)) {
				head.appendChild(child);
			} else {
				if (child.nodeType === 1 || child.nodeType === 3 && child.textContent?.trim()) inBody = true;
				bodyNodes.push(child);
			}
		}
		for (const node of bodyNodes) content.appendChild(node);
		root.appendChild(content);
	}
	// document.URL is read-only per spec, but linkedom allows mutation.
	// This sets the base URL for relative URL resolution and extractor matching.
	if (url) Reflect.set(document, 'URL', url);
	return document;
}
