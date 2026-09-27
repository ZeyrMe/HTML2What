/**
 * RFC-6201 find-stage schema.org fallback plan (strategy extracted from
 * the retired extraction-session runtime shell; the shell was deleted by
 * RFC-7201 Story C).
 *
 * Owns the pure decision half of the session method
 * `applySchemaOrgFallbackCanonical`: given the sanitized working document and
 * the schema.org text, decide whether the fallback retries the pipeline with
 * a content-root selector derived from the schema-matched element, or whether
 * the sanitized schema text itself becomes the content. The DOM effects
 * (sanitized-clone swap, retry execution, incumbent merge) stay in the
 * session; this module is deterministic and side-effect free.
 *
 * Module constraints:
 * - Depends only on sibling find-stage modules (`./schema`, `./locate`);
 *   no session, orchestrator, extractor, exporter, or StageHost imports.
 * - No host globals (`window`, `document`); the DOM document is injected.
 */

import { findElementBySchemaText } from './schema';
import { getElementSelector } from './locate';

/** Deterministic outcome of the schema.org fallback strategy. */
export type SchemaOrgFallbackPlan =
	| {
			readonly kind: 'content-selector';
			/** Selector of the schema-matched element for the retry attempt. */
			readonly selector: string;
	  }
	| {
			readonly kind: 'schema-text';
	  };

/**
 * Plan the schema.org fallback against (the sanitized clone of) the working
 * document: if the smallest element matching the schema text's first-paragraph
 * phrase is found, return its selector for a full pipeline retry; otherwise
 * report that the sanitized schema text itself must be used as content.
 */
export function planSchemaOrgFallback(doc: Document, schemaText: string): SchemaOrgFallbackPlan {
	const root = doc.body;
	const bestMatch = root ? findElementBySchemaText(root, schemaText) : null;
	if (bestMatch) {
		return { kind: 'content-selector', selector: getElementSelector(bestMatch, doc) };
	}
	return { kind: 'schema-text' };
}
