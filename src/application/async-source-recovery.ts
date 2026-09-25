/**
 * RFC-6201 Story B: async source-extractor fallback as an explicit
 * application recovery helper.
 *
 * The fallback logic historically lived as the implicit async source
 * extractor method on the extraction session. This module
 * owns the async extractor-runner execution and the canonical extractor
 * output construction as a pure function over an explicit, minimal host
 * port: the working document, the resolved/explicit effective URL, the
 * source-extractor options, schema.org data, the meta/metadata caches, and
 * the debug flag. All DOM/session effects flow through the injected
 * `AsyncSourceRecoveryHost`; the helper imports no session, orchestrator,
 * exporter, or legacy response type and adds no public API.
 */

import type { ExtractorRunner, SourceExtractorOptions } from '../sources/execution';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { CanonicalExtractorIncumbentMetadata } from '../stages/canonical-extractor-output';
import { buildCanonicalExtractorOutput } from '../stages/canonical-extractor-output';

/**
 * Minimal explicit host surface the recovery helper may touch. Implemented
 * by the application use case over the extraction session; the helper
 * performs no other DOM or session access.
 */
export interface AsyncSourceRecoveryHost {
	/** The current engine-owned working document. */
	getWorkingDocument(): Document;
	/** Resolved URL handed to the runner (`options.url || document.URL`). */
	getResolvedUrl(): string;
	/** Explicit URL used for relative resolution in the output builder. */
	getExplicitUrl(): string | undefined;
	/** Cached schema.org data. */
	getSchemaOrgData(): unknown;
	/** Extractor options forwarded to the runner. */
	getSourceExtractorOptions(): SourceExtractorOptions;
	/** Cached (or freshly extracted) incumbent metadata (primes the meta-tag cache). */
	getMetadata(): CanonicalExtractorIncumbentMetadata;
	/** Debug flag for the output builder's sanitizer logging. */
	isDebug(): boolean;
}

/**
 * Run one async source extractor and build its canonical stage export
 * (historically the async extractor path of `Defuddle.parse()`, then the
 * session method). Returns `null` when the runner finds no applicable
 * extractor or throws; failures never propagate to the caller.
 */
export async function tryAsyncSourceExtraction(
	host: AsyncSourceRecoveryHost,
	runner: ExtractorRunner
): Promise<CanonicalStageExport | null> {
	try {
		const doc = host.getWorkingDocument();
		const url = host.getResolvedUrl();
		const schemaOrgData = host.getSchemaOrgData();
		const startTime = Date.now();
		const execution = await runner(doc, url, schemaOrgData, host.getSourceExtractorOptions());
		if (!execution) return null;

		const metadata = host.getMetadata();
		return buildCanonicalExtractorOutput({
			doc,
			contentHtml: execution.contentHtml,
			variables: execution.variables,
			extractorId: execution.extractorId,
			metadata,
			startTime,
			effectiveUrl: host.getExplicitUrl(),
			debug: host.isDebug()
		});
	} catch (error) {
		console.error('Defuddle', 'Error in canonical async extraction:', error);
		return null;
	}
}
