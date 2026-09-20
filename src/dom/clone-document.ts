/**
 * RFC-2102 Story A — standard DOM clone adapter.
 *
 * Deep-clones a standard DOM `Document` into an isolated working document
 * using only capabilities read from the injected `source` (no concrete
 * linkedom/JSDOM imports, no host globals). The source is never mutated and
 * never used as a fallback; clone failures are structured typed errors.
 */

import { createCloneError, type CloneErrorCode, type DocumentCloneResult } from './contracts';

const DOCUMENT_NODE_TYPE = 9;

/**
 * Deep-clone `source`. Preserves doctype, head/base/meta, template/noscript
 * and script text (never executed), and the source URL. The clone shares no
 * node with `source`; on any unreliable clone a structured error is returned.
 */
export function cloneDocument(source: Document): DocumentCloneResult<Document> {
	if (
		typeof source !== 'object' ||
		source === null ||
		typeof source.cloneNode !== 'function' ||
		!source.documentElement
	) {
		return failure('invalid-source', 'clone source must be a Document exposing cloneNode() and a document element');
	}

	let clonedNode: Node;
	try {
		clonedNode = source.cloneNode(true);
	} catch (error) {
		return failure('clone-failed', `document.cloneNode(true) threw: ${describeThrownError(error)}`);
	}

	if (!isDocumentNode(clonedNode) || !clonedNode.documentElement) {
		return failure('clone-failed', 'document.cloneNode(true) did not produce a Document with a document element');
	}
	const clone = clonedNode;

	if (clone === source || clone.documentElement === source.documentElement) {
		return failure('isolation-violation', 'cloned document shares its root with the source document');
	}

	// linkedom clones do not carry the URL own property; re-apply it to the
	// engine-owned clone (never the source) and verify. On accessor-only
	// implementations Reflect.set is a no-op and the check below fails loudly
	// instead of returning a clone with the wrong URL.
	const sourceUrl = source.URL;
	if (clone.URL !== sourceUrl) {
		try {
			Reflect.set(clone, 'URL', sourceUrl);
		} catch {
			// Reported by the verification below.
		}
		if (clone.URL !== sourceUrl) {
			return failure('url-mismatch', `clone URL '${clone.URL}' cannot preserve source URL '${sourceUrl}'`);
		}
	}

	try {
		mirrorIsolatedTemplateContents(clone);
	} catch (error) {
		return failure('clone-failed', `template contents could not be mirrored: ${describeThrownError(error)}`);
	}

	try {
		installWorkingWindow(source, clone);
	} catch (error) {
		return failure('clone-failed', `working window could not be installed: ${describeThrownError(error)}`);
	}

	return { ok: true, document: clone };
}

/**
 * Runtime-validated narrowing from `Node` to `Document`.
 * `document.cloneNode(true)` is typed as returning `Node`, so the document
 * discriminants are checked explicitly instead of asserting the type.
 */
function isDocumentNode(node: Node): node is Document {
	return node.nodeType === DOCUMENT_NODE_TYPE && 'documentElement' in node && 'doctype' in node;
}

/**
 * Mirror `<template>` contents isolated in a content fragment (JSDOM,
 * browsers) as regular child nodes so tree APIs such as `textContent` observe
 * them on every backend. No-op when children already live on the element
 * (linkedom). If insertions are redirected into the fragment (spec-compliant
 * browsers), the stray copy is undone and the template is left as produced;
 * the fragment itself is never emptied, so serialization emits one copy.
 */
function mirrorIsolatedTemplateContents(clone: Document): void {
	for (const template of Array.from(clone.querySelectorAll('template'))) {
		const content = 'content' in template ? template.content : undefined;
		if (content === undefined || content.firstChild === null) continue;
		if (template.firstChild !== null) continue;

		for (const child of Array.from(content.childNodes)) {
			const copy = child.cloneNode(true);
			template.appendChild(copy);
			if (template.lastChild !== copy) {
				if (content.lastChild === copy) content.removeChild(copy);
				return;
			}
		}
	}
}

/**
 * Window members the engine reads off a working document's `defaultView`
 * (scratch-document parsing in extractors, MutationObserver capability
 * probes). Clone windows are unreliable across backends: linkedom clones
 * return a proxy whose known-member reads yield `null`, and JSDOM/browser
 * clones have `defaultView === null` entirely. The working document instead
 * gets a minimal frozen window carrying these members by reference from the
 * source window — never fewer capabilities than the source, and never more:
 * layout-only members (`getComputedStyle`, `matchMedia`) are deliberately
 * excluded so detached working documents stay unmeasured, exactly like the
 * per-attempt clones before RFC-2102.
 */
const CARRIED_WINDOW_MEMBERS: readonly string[] = ['DOMParser', 'MutationObserver'];

/** Throw (caught by `cloneDocument`) when the working window cannot be installed. */
function installWorkingWindow(source: Document, clone: Document): void {
	const sourceWindow = source.defaultView;
	if (!sourceWindow) return; // source has no window: nothing to carry

	const workingWindow: Record<string, unknown> = {};
	for (const key of CARRIED_WINDOW_MEMBERS) {
		const value: unknown = Reflect.get(sourceWindow, key);
		if (typeof value === 'function') workingWindow[key] = value;
	}
	Object.freeze(workingWindow);

	Object.defineProperty(clone, 'defaultView', {
		value: workingWindow,
		writable: false,
		configurable: true,
		enumerable: false
	});
	// The DOM types model `defaultView` as `Window | null`, but the installed
	// working window is a plain frozen record; read it through `unknown` so the
	// identity check type-checks without a cast and without narrowing.
	const installedView: unknown = clone.defaultView;
	if (installedView !== workingWindow) {
		throw new Error('clone defaultView could not be replaced with the working window');
	}
}

/** Extract a readable message from an unknown thrown value without casts. */
function describeThrownError(error: unknown): string {
	if (typeof error === 'object' && error !== null && 'message' in error) {
		const message: unknown = error.message;
		if (typeof message === 'string' && message !== '') return message;
	}
	return typeof error === 'string' ? error : 'unknown error';
}

/** Single construction path for failed clone results. */
function failure(code: CloneErrorCode, message: string): DocumentCloneResult<Document> {
	return { ok: false, error: createCloneError(code, message) };
}
