/**
 * RFC-6201 find-stage locate-content boundary (Story C increment).
 *
 * Owns the main-content location sequence that historically ran inline in
 * the find stage adapter (src/stages/ports.ts): contentSelector query,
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
		const defuddleAncestor = found.closest('[data-defuddle]');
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
