/**
 * RFC-6201 — canonical fallback builder.
 *
 * Builds the no-content fallback as a canonical stage payload without
 * runtime-shell/StageHost dependencies: DOM access goes through the
 * shared fallback-body serializer only, and the extractor-stage merge is the
 * pure DOM-free projection from canonical-extractor-merge.
 */

import type { CanonicalStageExport, CanonicalStageMetadata } from '../application/contracts/canonical-extraction';
import { mergeExtractorStageCanonical, type ExtractorStageMerge } from './canonical-extractor-merge';
import { serializeFallbackBody } from './normalize/fallback-body';
import { countHtmlWords } from '../utils';

/** Canonical metadata fields carried onto the fallback payload. */
export type CanonicalFallbackMetadata = CanonicalStageMetadata;

/** Structural inputs for the canonical fallback builder. */
export interface CanonicalFallbackInput {
	readonly doc: Document;
	readonly effectiveUrl: string | undefined;
	readonly metadata: CanonicalFallbackMetadata;
	readonly startTime: number;
	readonly extractorStage?: ExtractorStageMerge;
}

/**
 * Serialize the sanitized fallback body of `doc` against `effectiveUrl` and
 * wrap it in a `CanonicalStageExport`:
 * - `contentHtml` is the fallback serialization;
 * - metadata copies the supplied canonical stage metadata fields;
 * - `observability.wordCount` counts the fallback content,
 *   `observability.parseMs` is `Math.round(Date.now() - startTime)`;
 * - a supplied `extractorStage` is merged with the standard semantics.
 */
export function buildCanonicalFallback(input: CanonicalFallbackInput): CanonicalStageExport {
	const fallbackContent = serializeFallbackBody(input.doc, input.effectiveUrl);
	const result: CanonicalStageExport = {
		contentHtml: fallbackContent,
		metadata: {
			title: input.metadata.title,
			description: input.metadata.description,
			author: input.metadata.author,
			published: input.metadata.published,
			site: input.metadata.site,
			language: input.metadata.language,
			image: input.metadata.image,
		},
		observability: {
			wordCount: countHtmlWords(fallbackContent),
			parseMs: Math.round(Date.now() - input.startTime),
		},
	};
	return input.extractorStage
		? mergeExtractorStageCanonical(result, input.extractorStage)
		: result;
}
