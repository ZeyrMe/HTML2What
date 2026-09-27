/**
 * RFC-6201 find-stage locate-content boundary (Story C increment).
 *
 * Owns the main-content location sequence that historically ran inline in
 * the find stage adapter (historically in the deleted ports module): contentSelector query,
 * scored locate fallback, `data-defuddle` extractor-output expansion, and
 * the schema.org articleBody/text refinement for body-only hits. Moved
 * verbatim — same order, same log calls, same fallback/error results — so
 * the only change is ownership: the stage adapter now wires the canonical
 * `LocatedContent` contract and delegates the DOM sequence here.
 *
 * Module constraints:
 * - Depends only on sibling find-stage modules (`./locate`, `./schema`);
 *   no session, orchestrator, application, extractor, or exporter imports.
 * - No host globals (`window`, `document`); the working clone and the
 *   debug/log ports are always injected parameters.
 */

import { findMainContent } from './locate';
import { findElementBySchemaText, getSchemaText } from './schema';

/**
 * Maximum number of nodes (self + ancestors) examined when walking up
 * for a `data-defuddle` container. Bounded so a pathological clone
 * (cyclic/deep) can never turn the walk into an unbounded loop.
 */
const MAX_DATA_DEFUDDLE_WALK_DEPTH = 128;

/**
 * Self-inclusive, bounded ancestor walk replacing `closest('[data-defuddle]')`.
 *
 * Uses only `parentElement` + `hasAttribute` (widely portable across DOM
 * implementations, incl. linkedom/jsdom/browser clones) and stops at the
 * first non-element boundary instead of relying on spec `closest` traversal.
 */
function closestDataDefuddle(start: Element): Element | null {
	let node: Element | null = start;
	for (let depth = 0; node !== null && depth < MAX_DATA_DEFUDDLE_WALK_DEPTH; depth++) {
		if (typeof node.hasAttribute === 'function' && node.hasAttribute('data-defuddle')) {
			return node;
		}
		node = node.parentElement;
	}
	return null;
}

/** Injected locate-content inputs: working clone plus stage-level view. */
export interface LocateContentInput {
	/** Per-attempt working clone; read-only from the locate's perspective. */
	readonly clone: Document;
	/** Optional explicit content selector (attempt-merged options). */
	readonly contentSelector?: string;
	/** Cached schema.org data (extracted before scripts are stripped). */
	readonly schemaOrgData: unknown;
	/** Whether debug logging is enabled. */
	readonly debug: boolean;
	/** Structured log sink. */
	readonly log: (...args: unknown[]) => void;
}

/**
 * Locate the main content element in the working clone. Returns `null`
 * when nothing qualifies — the pipeline then takes the sanitized-body
 * fallback (fail-closed, no guessed root).
 */
export function locateMainContentElement(input: LocateContentInput): Element | null {
	let found: Element | null = null;
	if (input.contentSelector) {
		found = input.clone.querySelector(input.contentSelector);
		input.log('Using contentSelector:', input.contentSelector, found ? 'found' : 'not found');
	}
	if (!found) {
		found = findMainContent(input.clone, {
			debug: input.debug,
			log: (...args) => input.log(...args)
		});
	}

	// If the selected element is inside defuddle extractor output,
	// expand to the whole container so post + comments stay together.
	if (found) {
		const defuddleAncestor = closestDataDefuddle(found);
		if (defuddleAncestor) {
			found = defuddleAncestor;
		}
	}

	// If we fell back to <body>, try using schema.org articleBody/text
	// to find a more specific content element within the DOM.
	if (found && found.tagName.toLowerCase() === 'body') {
		const schemaText = getSchemaText(input.schemaOrgData);
		if (schemaText) {
			const schemaContent = findElementBySchemaText(input.clone.body, schemaText);
			if (schemaContent) {
				input.log('Found content element via schema.org text');
				found = schemaContent;
			}
		}
	}
	return found;
}
