/**
 * RFC-6201 Story B: schema.org fallback as an explicit application recovery
 * helper.
 *
 * The fallback logic historically lived as an implicit method of the
 * retired extraction-session runtime shell (deleted by RFC-7201 Story C). This module
 * owns the recovery sequencing as a pure function over an explicit,
 * minimal host port: it can read the current working document, run one
 * canonical attempt against an explicit document, emit a log line, and
 * sanitize schema HTML against an explicit document. All DOM/session
 * effects flow through the injected `SchemaOrgFallbackHost`; the helper
 * imports no session, orchestrator, extractor, exporter, or legacy response
 * type and adds no public API. The sanitized clone is local to the
 * fallback: the session's working document is never replaced, restored, or
 * swapped — every downstream consumer receives the clone as an explicit
 * document input.
 */

import type { ExtractionOptions } from '../types';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import { planSchemaOrgFallback } from '../stages/find/schema-fallback';
import { stripUnsafeElements } from '../dom/strip-unsafe-elements';
import { countHtmlWords } from '../utils';

/**
 * Minimal explicit host surface the recovery helper may touch. Implemented
 * by the application runtime hosts (src/application/runtime-hosts.ts);
 * the helper
 * performs no other DOM or session access. Each document-consuming port
 * receives the caller's sanitized clone as an explicit argument.
 */
export interface SchemaOrgFallbackHost {
	/** The current engine-owned working document. */
	getWorkingDocument(): Document;
	/** Run exactly one canonical attempt over the given document. */
	runCanonicalAttempt(
		overrideOptions: Partial<ExtractionOptions>,
		document: Document
	): CanonicalStageExport;
	/** Sanitize schema HTML against the given document. */
	sanitizeSchemaHtml(schemaText: string, document: Document): string;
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
 * full attempt with its selector over that clone; otherwise use the
 * sanitized schema text directly as content. The clone is passed only as an
 * explicit document input — the session's working document is never
 * mutated, and any retry error propagates to the caller unchanged.
 */
export function applySchemaOrgFallback(
	host: SchemaOrgFallbackHost,
	schemaText: string,
	incumbent: CanonicalStageExport
): SchemaOrgFallbackOutcome {
	// Re-extract from a sanitized clone so dangerous elements and URI
	// attributes (e.g. data:text/html in an img src) in the matched
	// element are stripped before the retry search, without touching the
	// engine-owned working document. Mobile styles / small images were
	// cached during the first parse, so the clone (which has no window)
	// doesn't need to be re-measured.
	const liveDoc = host.getWorkingDocument();
	const safeDoc = liveDoc.cloneNode(true) as Document;
	stripUnsafeElements(safeDoc.body);
	const plan = planSchemaOrgFallback(safeDoc, schemaText);
	if (plan.kind === 'content-selector') {
		// Re-run the full pipeline with the schema-identified element as the
		// content root so it benefits from the same cleanup as normal
		// extraction.
		host.log('Schema.org suggests a better content element, retrying with selector:', plan.selector);
		const override: Readonly<{ contentSelector: string }> = {
			contentSelector: plan.selector
		};
		return {
			stage: host.runCanonicalAttempt(override, safeDoc),
			retryOverride: override
		};
	} else {
		host.log('Using schema.org text as content (DOM element not found)');
		const safeSchemaHtml = host.sanitizeSchemaHtml(schemaText, safeDoc);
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
}
