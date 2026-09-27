/**
 * Extraction runtime record + preparation boundary (RFC-7201 Story A).
 *
 * The runtime is the explicit state record owned by one extraction call:
 * the read-only source document, the engine-owned working document, the
 * processing context, the merged options, and the cross-attempt caches
 * (schema.org, meta tags, metadata, mobile styles, small images).
 *
 * `prepareExtractionRuntime` is the single preparation entry: it creates
 * the processing context (fail-closed on invalid input), takes ownership
 * of a working document via the timed clone (never falling back to the
 * source), and runs the shadow-DOM/streaming-SSR/attribute-casing
 * preparation passes on the working copy only. The caller's document is
 * never mutated and no module-level mutable state exists.
 *
 * This module imports no concrete extraction stage (find/recover/filter/
 * normalize/export); the only DOM-facing dependencies are the input
 * preparation passes required by the preparation boundary.
 */

import { ExtractionOptions, MetaTagItem } from '../types';
import type { ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	createProcessingContext,
	type ProcessingContext
} from '../core/input/create-context';
import { prepareDocument } from '../core/input/prepare/runner';
import { createShadowDomPass } from '../core/input/prepare/shadow-dom';
import { createStreamingSsrPass } from '../core/input/prepare/streaming-ssr';
import { normalizeAttributeCasing } from '../core/input/prepare/attribute-casing';
import type { MobileStyleChange } from '../core/input/prepare/mobile-styles';
import { cloneDocument } from '../dom/clone-document';
import { ReadInputError, WorkingDocumentCloneError } from './errors';

/** Pipeline defaults merged once at the runtime-creating entry (RFC-2101 Story C). */
export const DEFAULT_PARSE_OPTIONS: ExtractionOptions = {
	removeExactSelectors: true,
	removePartialSelectors: true,
	removeHiddenElements: true,
	removeLowScoring: true,
	removeSmallImages: true,
	removeContentPatterns: true,
	includeReplies: 'extractors'
};

/**
 * Callers may pass an empty URL meaning "unspecified"; the context treats
 * it as absent.
 */
export function normalizeExplicitUrl(url: string | undefined): string | undefined {
	return typeof url === 'string' && url !== '' ? url : undefined;
}

/**
 * Explicit runtime state for one extraction call. `doc` is the engine-owned
 * working document (a clone after preparation, the source before it);
 * `sourceDoc` is the caller-owned, read-only input. The cache fields are
 * `undefined` until first population; `schemaOrgExtracted` distinguishes a
 * cached `undefined` from "never extracted".
 */
export interface ExtractionRuntime {
	sourceDoc: Document;
	doc: Document;
	context: ProcessingContext;
	options: ExtractionOptions;
	debug: boolean;
	/** Duration (ms) of the entry ownership clone; 0 until preparation runs. */
	entryCloneMs: number;
	schemaOrgData?: unknown;
	schemaOrgExtracted: boolean;
	metaTags?: MetaTagItem[];
	metadata?: ExtractionMetadataSnapshot;
	mobileStyles?: MobileStyleChange[];
	smallImages?: Set<string>;
}

/**
 * Create the runtime record without preparing the working document:
 * validates the input through the processing-context factory (invalid
 * input throws `ReadInputError`) and merges the parse defaults. `doc`
 * still aliases the source until {@link prepareRuntimeDocument} runs.
 */
export function createExtractionRuntimeBase(
	sourceDoc: Document,
	options: ExtractionOptions = {}
): ExtractionRuntime {
	const contextResult = createProcessingContext({
		document: sourceDoc,
		url: normalizeExplicitUrl(options.url)
	});
	if (!contextResult.ok) {
		throw new ReadInputError(contextResult.error);
	}

	return {
		sourceDoc,
		doc: sourceDoc,
		context: contextResult.context,
		options: {
			...DEFAULT_PARSE_OPTIONS,
			...options,
			url: contextResult.context.source.url
		},
		debug: options.debug || false,
		entryCloneMs: 0,
		schemaOrgData: undefined,
		schemaOrgExtracted: false,
		metaTags: undefined,
		metadata: undefined,
		mobileStyles: undefined,
		smallImages: undefined
	};
}

/**
 * Preparation boundary: take ownership of a working document (timed clone,
 * fail-closed via `WorkingDocumentCloneError`, never mutating or falling
 * back to the source), run the shadow-DOM/streaming-SSR preparation passes,
 * and normalize non-standard attribute casing. Idempotent per call: each
 * invocation clones freshly from the source and re-measures the duration
 * when profiling is enabled.
 */
export function prepareRuntimeDocument(runtime: ExtractionRuntime): void {
	const doProfile = runtime.options.profile ?? false;
	const entryCloneStart = doProfile ? performance.now() : 0;
	const cloneResult = cloneDocument(runtime.sourceDoc);
	const entryCloneMs = doProfile ? Math.round(performance.now() - entryCloneStart) : 0;
	if (!cloneResult.ok) {
		throw new WorkingDocumentCloneError(cloneResult.error);
	}
	runtime.doc = cloneResult.document;
	runtime.entryCloneMs = entryCloneMs;

	// Prepare the working document before any structural mutation (srcSet
	// normalization, noscript/lazy image resolution, removeImages): the
	// shadow DOM read must come from the caller's read-only document (cloneNode
	// does not copy attached shadow roots), and the source→working mapping
	// is only exact while the working copy is still pristine. Streaming SSR
	// resolution runs on the fully flattened light-DOM tree.
	prepareDocument(runtime.doc, {
		passes: [createShadowDomPass(runtime.sourceDoc), createStreamingSsrPass()]
	});

	// Normalize non-standard attribute casing (e.g. React SSR outputs
	// "srcSet" instead of "srcset") before any image processing.
	if (runtime.doc.body) {
		normalizeAttributeCasing(runtime.doc.body);
	}
}

/**
 * Full preparation entry: build the runtime record (context + defaults,
 * fail-closed on invalid input) and run the preparation boundary on it.
 * The returned runtime's `doc` is a distinct working document; the source
 * is left untouched.
 */
export function prepareExtractionRuntime(
	sourceDoc: Document,
	options: ExtractionOptions = {}
): ExtractionRuntime {
	const runtime = createExtractionRuntimeBase(sourceDoc, options);
	prepareRuntimeDocument(runtime);
	return runtime;
}
