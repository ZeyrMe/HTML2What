/**
 * `Defuddle` public API facade (RFC-2401 Story B).
 *
 * Since the production-path takeover this class is a pure facade: it builds
 * an `ExtractionRequest`, delegates to the application extraction use case
 * (src/application/extract.ts), and translates the `ExtractionResult` back
 * into the public `DefuddleResponse`. It owns no retry, fallback, or stage
 * sequencing decisions, and imports no stage, handler, extractor, or
 * markdown implementations — those live behind the use case, the unique
 * orchestrator (src/core/pipeline/orchestrator.ts), and the stage adapters
 * (src/stages/legacy/ports.ts).
 *
 * The historical legacy orchestration (retry chain, `parseInternal`,
 * `runOrchestratedPipeline`) is retained as unreachable rollback material in
 * src/application/legacy-session.ts and is removed in RFC-2401 Story C.
 */

import type { DefuddleOptions, DefuddleResponse } from './types';
import {
	createApplicationExtraction,
	type ApplicationExtraction
} from './application/extract';
import type { ExtractionRequest, ExtractionResult } from './application/contracts/extraction';

// Public structured error classes, owned by the application layer since the
// Story B takeover; re-exported here so the historical import surface
// (`import { DefuddleInputError } from 'defuddle/node'` etc.) is unchanged.
export { DefuddleInputError, DefuddleCloneError } from './application/errors';

export class Defuddle {
	private readonly extraction: ApplicationExtraction;

	/**
	 * Create a new Defuddle instance
	 *
	 * Builds the ExtractionRequest and the application extraction runtime.
	 * The runtime creates the processing context (RFC-2101 Story C entry),
	 * resolving the effective URL (explicit options.url > document URL >
	 * none) and merging the default options once. Structured invalid input
	 * throws `DefuddleInputError`.
	 *
	 * @param doc - The document to parse (read-only; the engine clones)
	 * @param options - Options for parsing
	 */
	constructor(doc: Document, options: DefuddleOptions = {}) {
		const request: ExtractionRequest<Document> = {
			document: doc,
			url: options.url,
			options
		};
		this.extraction = createApplicationExtraction(request);
	}

	/**
	 * Effective page URL resolved by the processing context
	 * (`explicit` > `document` > `none`); `undefined` when no URL was resolvable.
	 */
	get effectiveUrl(): string | undefined {
		return this.extraction.effectiveUrl;
	}

	/**
	 * Parse the document and extract its main content
	 */
	parse(): DefuddleResponse {
		return toPublicResponse(this.extraction.extract());
	}

	/**
	 * Parse the document asynchronously. Checks for extractors that prefer
	 * async (e.g. YouTube transcripts) before sync, then falls back to async
	 * extractors if sync parse yields no content.
	 */
	async parseAsync(): Promise<DefuddleResponse> {
		return toPublicResponse(await this.extraction.extractAsync());
	}

	/**
	 * Fetch only async variables (e.g. transcript) without re-parsing.
	 * Safe to call after parse() — the use case caches schema.org data since
	 * the pipeline strips script tags from the working document.
	 */
	fetchAsyncVariables(): Promise<{ [key: string]: string } | null> {
		return this.extraction.fetchAsyncVariables();
	}
}

/**
 * Translate an `ExtractionResult` into the public `DefuddleResponse`: the
 * migration-period attempt diagnostics are additive on the application
 * contract only, so the public response shape is unchanged.
 */
function toPublicResponse(result: ExtractionResult): DefuddleResponse {
	const { attempts: _attempts, ...response } = result;
	return response;
}
