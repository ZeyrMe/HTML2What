/**
 * RFC-6201 Story B: schema.org fallback as an explicit application recovery
 * helper.
 *
 * The fallback logic historically lived as the implicit
 * `ExtractionSession.applySchemaOrgFallbackCanonical` method. This module
 * owns the recovery sequencing as a pure function over an explicit,
 * minimal host port: it can read the current working document, temporarily
 * replace it (and restore it in a `finally`), run one canonical attempt,
 * emit a log line, and sanitize schema HTML. All DOM/session effects flow
 * through the injected `SchemaOrgFallbackHost`; the helper imports no
 * session, orchestrator, extractor, exporter, or legacy response type and
 * adds no public API.
 */

import type { DefuddleOptions } from '../types';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import { planSchemaOrgFallback } from '../stages/find/schema-fallback';
import { sanitizeExtractorHtml } from '../stages/normalize/extractor-output';
import { stripUnsafeElements } from '../dom/strip-unsafe-elements';
import { countHtmlWords } from '../utils';

/**
 * Minimal explicit host surface the recovery helper may touch. Implemented
 * by the application use case over the `ExtractionSession`; the helper
 * performs no other DOM or session access.
 */
export interface SchemaOrgFallbackHost {
	/** The current engine-owned working document. */
	getWorkingDocument(): Document;
	/** Replace the working document (sanitized clone swap / restoration). */
	replaceWorkingDocument(doc: Document): void;
	/** Run exactly one canonical extraction attempt with an options override. */
	runCanonicalAttempt(overrideOptions: Partial<DefuddleOptions>): CanonicalStageExport;
	/** Sanitize schema HTML against the current working document. */
	sanitizeSchemaHtml(schemaText: string): string;
	/** Emit a debug log line. */
	log(...args: unknown[]): void;
}

/**
 * Minimal DOM-free decision/transaction contract (RFC-6201 Story B):
 * the recovery outcome plus the options override the retry actually
 * executed, so the attempt-policy executor can report the executed
 * override instead of the frozen rule's (empty) default one.
 */
export interface SchemaOrgFallbackOutcome {
	/** Resulting canonical stage (retry attempt or sanitized schema text). */
	readonly stage: CanonicalStageExport;
	/** The contentSelector override the retry ran with, when it did. */
	readonly retryOverride?: Readonly<{ contentSelector: string }>;
}

/**
 * Schema.org special fallback (historically the schema retry block of
 * `Defuddle.parse()`, then the session method): search the schema text on a
 * sanitized clone of the working document; if an element matches, re-run a
 * full attempt with its selector; otherwise use the sanitized schema text
 * directly as content. The original working document is always restored,
 * even when the retry attempt throws.
 */
export function applySchemaOrgFallback(
	host: SchemaOrgFallbackHost,
	schemaText: string,
	incumbent: CanonicalStageExport
): SchemaOrgFallbackOutcome {
	// Re-extract from a sanitized clone so dangerous elements and URI
	// attributes (e.g. data:text/html in an img src) in the matched
	// element are stripped before the retry search, without corrupting
	// the working document for any later attempt. Mobile styles / small
	// images were cached during the first parse, so the clone (which has
	// no window) doesn't need to be re-measured.
	const liveDoc = host.getWorkingDocument();
	const safeDoc = liveDoc.cloneNode(true) as Document;
	stripUnsafeElements(safeDoc.body);
	host.replaceWorkingDocument(safeDoc);
	try {
		const plan = planSchemaOrgFallback(safeDoc, schemaText);
		if (plan.kind === 'content-selector') {
			// Re-run the full pipeline with the schema-identified element as the
			// content root so it benefits from the same cleanup as normal extraction.
			host.log('Schema.org suggests a better content element, retrying with selector:', plan.selector);
			const override: Readonly<{ contentSelector: string }> = {
				contentSelector: plan.selector
			};
			return {
				stage: host.runCanonicalAttempt(override),
				retryOverride: override
			};
		} else {
			host.log('Using schema.org text as content (DOM element not found)');
			const safeSchemaHtml = host.sanitizeSchemaHtml(schemaText);
			return {
				stage: {
					...incumbent,
					contentHtml: safeSchemaHtml,
					observability: {
						...incumbent.observability,
						wordCount: countHtmlWords(safeSchemaHtml)
					}
				}
			};
		}
	} finally {
		host.replaceWorkingDocument(liveDoc);
	}
}
