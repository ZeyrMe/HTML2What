/**
 * RFC-6201 find-stage schema.org JSON-LD extraction strategy (migrated from
 * the extraction session, src/application/extraction-session.ts).
 *
 * Owns the DOM extraction of schema.org data that historically lived as the
 * session method `_extractSchemaOrgData`, moved verbatim: same
 * `script[type="application/ld+json"]` query, same comment/CDATA stripping
 * chain, same `@graph` flattening, same parse-error semantics (log and skip
 * the script, keep processing the remaining ones), same recursive HTML-entity
 * decoding of every decoded string value. The only change is ownership and
 * injection: the document, the entity-decode port, and the debug flag are
 * explicit parameters instead of session state.
 *
 * Module constraints:
 * - Depends only on shared utils (`isRecord`); no session, orchestrator,
 *   extractor, exporter, or StageHost imports.
 * - No host globals (`window`, `document`); the DOM document is injected.
 * - The entity decoder is an injected port so the module itself stays free
 *   of DOM-implementation specifics (`decodeHTMLEntities` in utils/dom).
 */

import { isRecord } from '../../utils/unknown';

/** Inputs for the schema.org JSON-LD extraction strategy. */
export interface ExtractSchemaOrgDataInput {
	/** Document whose `application/ld+json` scripts are read. */
	readonly doc: Document;
	/**
	 * Decoding port applied to every extracted string value. The caller owns
	 * the DOM implementation (historically the session's `decodeHTMLEntities`
	 * bound to the working document).
	 */
	readonly decodeHtmlEntities: (text: string) => string;
	/** When true, a parse failure additionally logs the offending JSON. */
	readonly debug?: boolean;
}

/**
 * Extract schema.org data from a document's `application/ld+json` scripts.
 *
 * Each script's text content is cleaned (line/block comments, CDATA
 * wrappers), parsed as JSON, and either flattened from a top-level `@graph`
 * array or appended as-is; string values (at any depth) are decoded through
 * the injected entity-decode port. Scripts that fail to parse are logged
 * (`console.error`) and skipped without aborting the extraction.
 */
export function extractSchemaOrgData(input: ExtractSchemaOrgDataInput): unknown[] {
	const doc = input.doc;
	const debug = input.debug ?? false;
	const decodeHtmlEntities = input.decodeHtmlEntities;
	const schemaScripts = doc.querySelectorAll('script[type="application/ld+json"]');
	const rawSchemaItems: unknown[] = [];

	schemaScripts.forEach(script => {
		let jsonContent = script.textContent || '';

		try {
			jsonContent = jsonContent
				.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
				.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
				.replace(/^\s*(\*\/|\/\*)\s*|\s*(\*\/|\/\*)\s*$/g, '')
				.trim();

			const jsonData: unknown = JSON.parse(jsonContent);

			if (isRecord(jsonData) && Array.isArray(jsonData['@graph'])) {
				rawSchemaItems.push(...jsonData['@graph']);
			} else {
				rawSchemaItems.push(jsonData);
			}
		} catch (error) {
			console.error('Defuddle: Error parsing schema.org data:', error);
			if (debug) {
				console.error('Defuddle: Problematic JSON content:', jsonContent);
			}
		}
	});

	const decodeStringsInObject = (item: unknown): unknown => {
		if (typeof item === 'string') {
			return decodeHtmlEntities(item);
		} else if (Array.isArray(item)) {
			return item.map(decodeStringsInObject);
		} else if (isRecord(item)) {
			const newItem: Record<string, unknown> = {};
			for (const key in item) {
				if (Object.prototype.hasOwnProperty.call(item, key)) {
					newItem[key] = decodeStringsInObject(item[key]);
				}
			}
			return newItem;
		}
		return item;
	};

	return rawSchemaItems.map(decodeStringsInObject);
}
