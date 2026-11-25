/**
 * RFC-6201 Story C — export-stage canonical payload assembly (ported from
 * ports.ts).
 *
 * This module owns the canonical export payload assembly that used to live
 * inline in the `export` port (historically in the deleted ports module): debug selector capture,
 * the sanitize/serialize sequence (owned by the sibling `sanitize-content.ts`
 * module — `sanitizeStageContent`), word count and parse-time observability,
 * the debug-gated removals/diagnostics projection, the profile-gated profile
 * attachment, and the extractor-stage metadata merge. The bodies are moved
 * verbatim — same field order, same debug/profile conditions, same
 * extractor-stage merge semantics.
 *
 * Module constraints:
 * - Depends only on export-stage sibling modules, canonical stage input
 *   types, the removal diagnostics sink, the diagnostics aggregator, utils,
 *   and the DOM-free extractor-stage merge. No dependency on
 *   `src/application/*` beyond the canonical contract types, the extraction
 *   session, the deleted compat ports module, the pipeline adapter module, or any
 *   public facade.
 * - No host globals; the working document and content root are injected.
 * - A null root is not handled here — the port owns the null-root fallback
 *   envelope.
 */

import type { CanonicalStageExport, CanonicalStageMetadata } from '../../application/contracts/canonical-extraction';
import type { CoverImageUpgradeBridge } from '../canonical-input';
import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';
import { getElementSelector } from '../find/locate';
import {
	mergeExtractorStageCanonical,
	type ExtractorStageMerge
} from '../canonical-extractor-merge';
import { sanitizeStageContent } from './sanitize-content';
import { aggregateRemovalSnapshot, createDiagnosticAggregator } from '../../diagnostics/aggregate';
import { countHtmlWords } from '../../utils';

/**
 * Minimal structural host view the export sequence needs: the working
 * document (selector capture), the debug flag, and the profile flag resolved
 * from the host options. The sequence never touches the application host
 * itself.
 */
export interface ExportStageHost {
	/** Working document — getElementSelector builds the debug selector here. */
	readonly doc: Document;
	/** Whether debug logging is enabled on the host. */
	readonly debug: boolean;
	/** Whether profiling is enabled on the host (`options.profile ?? false`). */
	readonly profile: boolean | undefined;
}

/**
 * Minimal structural input the export sequence needs. This is a
 * purpose-built stage contract, not an alias of the application-layer
 * attempt input: only the fields the sequence actually consumes.
 */
export interface ExportStageInput {
	/** Canonical stage metadata view projected onto the export metadata. */
	readonly metadata: CanonicalStageMetadata;
	/** Latest cover URL, including the normalize-stage resolution upgrade. */
	readonly coverImage?: CoverImageUpgradeBridge;
	/** Attempt start time, used for `parseMs`. */
	readonly startTime: number;
	/** Removal diagnostics sink projected onto the canonical removal snapshot. */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Profile accumulator when profiling is enabled; undefined otherwise. */
	readonly profile: Record<string, number> | undefined;
	/** Extractor metadata merge armed on the selector/fallback path, if any. */
	readonly extractorStage: ExtractorStageMerge | undefined;
	/** Narrow structural host view (document, debug, profile flags). */
	readonly host: ExportStageHost;
}

/**
 * Assemble the canonical export payload for a located (non-null) content
 * element: sanitize the tree, count words, project observability, and apply
 * the extractor-stage metadata merge. The caller wraps the result in the
 * canonical exported-output envelope.
 */
export function runExportStagePipeline(
	mainContent: HTMLElement,
	input: ExportStageInput
): CanonicalStageExport {
	// Neutralizing an unsafe root strips the selector's id/class.
	const debugSelector = input.host.debug ? getElementSelector(mainContent, input.host.doc) : '';

	// RFC-6201 Story C increment: the sanitize/serialize sequence
	// (dangerous element/attribute stripping plus the never-serialize-an-
	// unsafe-root gate) is owned by the export-stage module
	// src/stages/export/sanitize-content.ts; this helper only wires the
	// canonical export contract.
	const content = sanitizeStageContent(mainContent);
	let textLength = 0;
	let linkedLength = 0;
	const measureLinks = (node: Node, inLink: boolean): void => {
		if (node.nodeType === 3) {
			const length = (node.nodeValue ?? '').replace(/\s/g, '').length;
			textLength += length;
			if (inLink) linkedLength += length;
			return;
		}
		const linked = inLink || (node.nodeType === 1 && (node as Element).tagName === 'A');
		for (const child of Array.from(node.childNodes)) measureLinks(child, linked);
	};
	measureLinks(mainContent, false);
	const endTime = Date.now();
	const canonical: CanonicalStageExport = {
		contentHtml: content,
		metadata: {
			title: input.metadata.title,
			description: input.metadata.description,
			author: input.metadata.author,
			published: input.metadata.published,
			site: input.metadata.site,
			language: input.metadata.language,
			image: input.coverImage?.current ?? input.metadata.image,
		},
		observability: {
			wordCount: countHtmlWords(content),
			linkDensity: textLength === 0 ? 0 : linkedLength / textLength,
			parseMs: Math.round(endTime - input.startTime),
			...(input.host.debug ? {
				contentSelector: debugSelector,
				...(() => {
					const removals = input.removalSink.snapshot();
					const aggregator = createDiagnosticAggregator();
					aggregateRemovalSnapshot(aggregator, removals);
					return { removals, diagnostics: aggregator.snapshot() };
				})(),
			} : {}),
			...(input.host.profile ? { profile: input.profile } : {}),
		},
	};

	return input.extractorStage
		? mergeExtractorStageCanonical(canonical, input.extractorStage)
		: canonical;
}
