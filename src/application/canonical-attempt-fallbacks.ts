/**
 * RFC-6201 Story C: canonical attempt fallback/error builders.
 *
 * The canonical attempt path (`runAttemptCanonical`) must not assemble a
 * legacy `DefuddleResponse` first and project it through
 * `projectLegacyResponseToCanonicalStage`. These pure helpers construct the
 * empty-document and processing-error results directly in the
 * `CanonicalStageExport` contract, mirroring exactly what the legacy
 * projection produced for those branches. DOM-free by construction.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';

/** Metadata subset carried by the canonical stage contract. */
export interface CanonicalFallbackMetadata {
	readonly title: string;
	readonly description: string;
	readonly author: string;
	readonly published: string;
	readonly site: string;
	readonly language: string;
}

/**
 * Empty/broken-document guard result (no documentElement, e.g. empty HTML or
 * bot-blocked pages). Equivalent to projecting the historical empty
 * `DefuddleResponse` — empty content, empty metadata, zero word count.
 */
export function buildEmptyDocumentCanonicalExport(
	parseMs: number,
): CanonicalStageExport {
	return {
		contentHtml: '',
		metadata: {
			title: '',
			description: '',
			author: '',
			published: '',
			site: '',
			language: '',
		},
		observability: {
			wordCount: 0,
			parseMs,
		},
	};
}

/**
 * Processing-error result for the canonical attempt path. The fallback body
 * HTML becomes the content; page metadata and word count are preserved as the
 * legacy error response did.
 */
export function buildErrorCanonicalExport(
	contentHtml: string,
	metadata: CanonicalFallbackMetadata,
	wordCount: number,
	parseMs: number,
): CanonicalStageExport {
	return {
		contentHtml,
		metadata: {
			title: metadata.title,
			description: metadata.description,
			author: metadata.author,
			published: metadata.published,
			site: metadata.site,
			language: metadata.language,
		},
		observability: {
			wordCount,
			parseMs,
		},
	};
}
