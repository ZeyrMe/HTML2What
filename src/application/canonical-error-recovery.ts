/**
 * RFC-6201: canonical error fallback as an explicit application helper.
 *
 * The catch branch historically lived inline at the bottom of the canonical
 * attempt body (`runAttemptCanonical` on the application session): log the
 * processing error, serialize the fallback body over the working document and
 * the session base explicit URL, build the error `CanonicalStageExport` from
 * the incumbent metadata and the fallback word count, and merge an
 * armed extractor stage (e.g. from a selector-adapt error) exactly like the
 * historical recursive-call wrapper did.
 *
 * All DOM/session access flows through the injected
 * `CanonicalErrorRecoveryHost`; the helper imports no extraction session,
 * orchestrator, legacy response type, or public facade, owns no five-stage
 * pipeline, and adds no public API.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';
import { buildErrorCanonicalExport } from './canonical-attempt-fallbacks';
import { mergeExtractorStageCanonical, type ExtractorStageMerge } from '../stages/canonical-extractor-merge';
import { serializeFallbackBody } from '../stages/normalize/fallback-body';
import { countHtmlWords } from '../utils';

/**
 * Minimal explicit host surface the error fallback helper may touch.
 * Implemented by the session owner; the helper performs no other DOM or
 * session access.
 */
export interface CanonicalErrorRecoveryHost {
	/** The current engine-owned working document the fallback body is serialized from. */
	getWorkingDocument(): Document;
	/** Session base explicit URL used for relative resolution in the fallback body. */
	getExplicitUrl(): string | undefined;
	/** Cached incumbent metadata (including optional image metadata). */
	getMetadata(): {
		title: string;
		description: string;
		author: string;
		published: string;
		site: string;
		language: string;
		image?: string;
	};
	/** Extractor stage merge armed before the error reached this branch, if any. */
	getExtractorStage(): ExtractorStageMerge | undefined;
	/** Attempt start timestamp (ms) the error result's parseMs is measured from. */
	getStartTime(): number;
}

/** Body serializer: same signature as `serializeFallbackBody`. */
export type FallbackBodySerializer = typeof serializeFallbackBody;
/** Word counter: same signature as `countHtmlWords`. */
export type FallbackWordCounter = typeof countHtmlWords;

/**
 * Build the canonical error fallback for one failed attempt.
 *
 * Semantics frozen from the inline canonical catch branch:
 * - a fixed failure message is logged through `console.error` with the
 *   engine-neutral `'Error processing document:'` prefix (the historical
 *   `'Defuddle'` brand argument was removed by the RFC-6201 Story C
 *   closeout) before any fallback work; raw errors and page data are never logged;
 * - the fallback body is serialized from the working document and the
 *   session base explicit URL (attempt overrides do not affect resolution);
 * - the error export carries the incumbent metadata, the fallback
 *   word count, and the elapsed attempt time rounded to whole ms;
 * - an armed extractor stage merges into the error result exactly like the
 *   historical recursive-call wrapper did.
 */
export function recoverCanonicalAttemptError(
	host: CanonicalErrorRecoveryHost,
	error: unknown,
	serialize: FallbackBodySerializer = serializeFallbackBody,
	countWords: FallbackWordCounter = countHtmlWords
): CanonicalStageExport {
	console.error('Error processing document:');
	const errorContent = serialize(host.getWorkingDocument(), host.getExplicitUrl());
	const canonicalError = buildErrorCanonicalExport(
		errorContent,
		{
			title: host.getMetadata().title,
			description: host.getMetadata().description,
			author: host.getMetadata().author,
			published: host.getMetadata().published,
			site: host.getMetadata().site,
			language: host.getMetadata().language,
			image: host.getMetadata().image
		},
		countWords(errorContent),
		Math.round(Date.now() - host.getStartTime())
	);
	const extractorStage = host.getExtractorStage();
	return extractorStage ? mergeExtractorStageCanonical(canonicalError, extractorStage) : canonicalError;
}
