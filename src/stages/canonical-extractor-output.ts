/**
 * Shared canonical output assembly for source-extractor results.
 *
 * Both the sync html-extractor stage path and the async extractor runner
 * assemble their `CanonicalStageExport` here: sanitize the extractor HTML,
 * prefer truthy extractor variables over incumbent metadata, filter custom
 * variables, and compute observability (wordCount over sanitized content,
 * parseMs as rounded wall-clock since the attempt start).
 *
 * This module is session-free: it takes a structural input and returns the
 * canonical stage export. It must never import the application extraction
 * session, stage host, ports, or legacy response types.
 */

import type { CanonicalStageExport } from '../application/contracts/canonical-extraction';
import { getCustomExtractorVariables } from './canonical-extractor-merge';
import { sanitizeExtractorHtml } from './normalize/extractor-output';
import { countHtmlWords } from '../utils';

/** Incumbent metadata the extractor variables override when truthy. */
export interface CanonicalExtractorIncumbentMetadata {
	title: string;
	description: string;
	author: string;
	published: string;
	site: string;
	language: string;
	image?: string;
}

/** Structural input for building a canonical source-extractor export. */
export interface CanonicalExtractorOutputInput {
	/** Working Document used to parse and sanitize the extractor fragment. */
	doc: Document;
	/** Raw HTML produced by the extractor. */
	contentHtml: string;
	/** Variables returned by the extractor (standard + custom keys). */
	variables: { [key: string]: string } | undefined;
	/** Identifier of the extractor that produced the content. */
	extractorId: string;
	/** Incumbent metadata; extractor variables win field-by-field when truthy. */
	metadata: CanonicalExtractorIncumbentMetadata;
	/** Attempt start timestamp (ms) used for parseMs. */
	startTime: number;
	/** Effective page URL for relative-URL resolution. */
	effectiveUrl?: string;
	/** Enables normalize-stage debug logging inside the sanitizer. */
	debug?: boolean;
}

/**
 * Build the canonical stage export for a source-extractor result.
 *
 * Guarantees (shared by the sync html stage and the async extractor path):
 * - `contentHtml` is the sanitized/normalized extractor output,
 * - metadata fields use truthy extractor variables over the incumbent values,
 * - `extractorType` is the extractor id,
 * - custom (non-standard) variables are kept; the key is omitted entirely
 *   when there are none,
 * - `wordCount` counts the sanitized content and `parseMs` is
 *   `Math.round(Date.now() - startTime)`.
 */
export function buildCanonicalExtractorOutput(
	input: CanonicalExtractorOutputInput
): CanonicalStageExport {
	const sanitizedContentHtml = sanitizeExtractorHtml(
		input.doc,
		input.contentHtml,
		input.effectiveUrl,
		input.debug ?? false
	);
	const { variables, metadata } = input;
	const customVariables = getCustomExtractorVariables(variables);
	return {
		contentHtml: sanitizedContentHtml,
		metadata: {
			title: variables?.title || metadata.title,
			description: variables?.description || metadata.description,
			author: variables?.author || metadata.author,
			published: variables?.published || metadata.published,
			site: variables?.site || metadata.site,
			language: variables?.language || metadata.language,
			image: variables?.image || metadata.image,
		},
		extractorType: input.extractorId,
		...(customVariables ? { variables: customVariables } : {}),
		observability: {
			wordCount: countHtmlWords(sanitizedContentHtml),
			parseMs: Math.round(Date.now() - input.startTime),
		},
	};
}
