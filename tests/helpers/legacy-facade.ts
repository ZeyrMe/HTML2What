/**
 * RFC-6201 Story D batch 3 — historical test-only `Defuddle` facade.
 *
 * `src/defuddle.ts` was deleted from production: no production entry
 * (`src/node.ts`, `src/browser.ts`, `src/hardfork.ts`, `src/cli.ts`,
 * `src/public/**`) imports the class any more, and the package exports are
 * frozen to the hard-fork contract (`read` / `exportDocument`). The class
 * is preserved verbatim here as a clearly-marked historical test boundary
 * so the legacy test suite (Story D batch 4) can keep running until those
 * tests are migrated to canonical/golden gates or deleted.
 *
 * It is a pure facade over `createApplicationExtraction`: it owns no retry,
 * fallback, or stage sequencing decisions, and imports no stage, handler,
 * extractor, or markdown implementations.
 */

import type { DefuddleOptions, DefuddleResponse } from '../../src/types';
import {
	createApplicationExtraction,
	type ApplicationExtraction
} from '../../src/application/extract';
import type { ExtractionRequest, ExtractionResult } from '../../src/application/contracts/extraction';

// Structured error classes owned by the application layer; re-exported so
// historical tests (`import { DefuddleInputError } ...`) keep working.
export { DefuddleInputError, DefuddleCloneError } from '../../src/application/errors';

export class Defuddle {
	private readonly extraction: ApplicationExtraction;

	/**
	 * Create a new Defuddle instance
	 *
	 * Builds the ExtractionRequest and the application extraction runtime.
	 * Structured invalid input throws `DefuddleInputError`.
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
