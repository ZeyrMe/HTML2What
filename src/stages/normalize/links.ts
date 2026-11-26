/**
 * RFC-6201 Story C — normalize-stage special-link handling.
 *
 * `unwrapSpecialLinks` (with its private `unwrapElement` helper) migrated
 * verbatim from `src/standardize.ts` as part of the normalize-stage boundary
 * move. Behavior, DOM operations, processing order, and the link-restructure
 * semantics are unchanged: links inside inline code are unwrapped,
 * `javascript:` links are unwrapped, links wrapping block content with a
 * heading are restructured into heading-internal links, and `href="#…"`
 * links wrapping headings are unwrapped. `doc` is passed explicitly instead
 * of relying on standardizer-implicit state. The migration to explicit local
 * anchor collection is complete; rule behavior and processing order are
 * unchanged. No compatibility alias is kept. Call sites keep the step name
 * `unwrapSpecialLinks`.
 */
export function unwrapSpecialLinks(element: Element, doc: Document): void {
	// Unwrap links inside inline code — markdown can't render links in backtick code.
	// The code ancestor must be a descendant context below `element` itself.
	collectDescendantAnchors(element).forEach(link => {
		if (hasCodeAncestorBelow(link, element)) unwrapElement(link);
	});
	// Unwrap javascript: links — keep text, remove the link
	collectDescendantAnchors(element).forEach(link => {
		const href = link.getAttribute('href');
		if (href?.startsWith('javascript:')) unwrapElement(link);
	});
	// Restructure links that wrap block content containing a heading (e.g. article cards).
	// <a href="/x"><h2>Title</h2><p>desc</p></a>
	// → <h2><a href="/x">Title</a></h2><p>desc</p>
	// This produces valid HTML that any markdown converter handles correctly.
	collectDescendantAnchors(element).forEach(link => {
		const href = link.getAttribute('href');
		if (!href || href.startsWith('#')) return;
		const heading = Array.from(link.children).find(
			c => /^H[1-6]$/.test(c.nodeName)
		) as Element | undefined;
		if (!heading) return;
		// Move the href into the heading by wrapping its children in a new <a>
		const innerLink = doc.createElement('a');
		innerLink.setAttribute('href', href);
		while (heading.firstChild) innerLink.appendChild(heading.firstChild);
		heading.appendChild(innerLink);
		// Unwrap the outer <a>, leaving the heading and siblings in place
		unwrapElement(link);
	});
	// Unwrap anchor links that wrap headings (e.g. clickable section headers)
	collectDescendantAnchors(element).forEach(link => {
		const href = link.getAttribute('href');
		if (href?.startsWith('#') && hasDescendantHeading(link)) {
			unwrapElement(link);
		}
	});
}

/**
 * True when any strict descendant of `link` is an h1–h6. Local traversal
 * over `children`, excluding `link` itself, with no querySelector use.
 */
function hasDescendantHeading(link: Element): boolean {
	for (const child of Array.from(link.children)) {
		if (/^H[1-6]$/.test(child.nodeName)) return true;
		if (child.childElementCount > 0 && hasDescendantHeading(child)) return true;
	}
	return false;
}

/**
 * Collects descendant `<a>` elements of `root` (never `root` itself) via an
 * explicit recursive walk over `children`, replacing tree-wide `querySelectorAll`.
 */
function collectDescendantAnchors(root: Element): Element[] {
	const anchors: Element[] = [];
	for (const child of Array.from(root.children)) {
		if (child.nodeName === 'A') anchors.push(child);
		if (child.childElementCount > 0) anchors.push(...collectDescendantAnchors(child));
	}
	return anchors;
}

/** True when `link` has a `<code>` ancestor strictly below `root`. */
function hasCodeAncestorBelow(link: Element, root: Element): boolean {
	let current: Element | null = link.parentElement;
	while (current && current !== root) {
		if (current.nodeName === 'CODE') return true;
		current = current.parentElement;
	}
	return false;
}

function unwrapElement(el: Element): void {
	while (el.firstChild) {
		el.parentNode?.insertBefore(el.firstChild, el);
	}
	el.remove();
}

/** Preserve only targets referenced from the selected content, before wrapper cleanup. */
export function preserveInternalLinkTargets(root: Element): void {
	const elements: Element[] = [];
	const collect = (element: Element): void => {
		elements.push(element);
		for (const child of Array.from(element.children)) collect(child);
	};
	collect(root);
	const targets = new Set<string>();
	for (const element of elements) {
		element.removeAttribute('data-h2w-target');
		const href = element.tagName.toLowerCase() === 'a' ? element.getAttribute('href') : null;
		if (href?.startsWith('#') && href.length > 1) {
			try { targets.add(decodeURIComponent(href.slice(1))); } catch { targets.add(href.slice(1)); }
		}
	}
	for (const element of elements) {
		const id = element.getAttribute('id') ?? (element.tagName.toLowerCase() === 'a' ? element.getAttribute('name') : null);
		if (id !== null && targets.has(id)) element.setAttribute('data-h2w-target', id);
	}
}
