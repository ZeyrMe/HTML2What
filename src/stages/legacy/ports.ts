/**
 * Legacy five-stage adapter ports (RFC-2401 Story B).
 *
 * This module owns the stage adapters that used to live inside
 * `Defuddle.runOrchestratedPipeline` (RFC-2202 Story B compat adapter). The
 * bodies are moved verbatim — same order, same profileStep keys, same debug
 * removal accumulation, same fallback/error results — so routing through the
 * single orchestrator (`src/core/pipeline/orchestrator.ts`) changes nothing
 * observable. The only change is ownership: the adapters are no longer owned
 * by the facade; they are injected into the orchestrator by the application
 * extraction use case (and by the retained legacy rollback material).
 *
 * The adapters operate against `LegacyStageHost` — a structural view of the
 * legacy extraction session (src/application/legacy-session.ts) that provides
 * the historical helper methods. The host interface keeps this module
 * decoupled from the application layer (no reverse dependency on the use
 * case or session class).
 *
 * Stage mapping (verbatim from the legacy parseInternal steps):
 * - find: locate the main content element (contentSelector or scoring, then
 *   data-defuddle expansion and schema.org text refinement).
 * - recover: metadata-block removal plus footnote/callout family recovery —
 *   the steps that rescue content the removal passes would otherwise destroy.
 * - filter: the removal passes (small images, hidden elements, selectors,
 *   scoring, content patterns).
 * - normalize: standardization, URL resolution, image dedupe/cover removal.
 * - export: sanitize, serialize, and assemble the `DefuddleResponse`.
 */

import type { DefuddleMetadata, DefuddleOptions, DefuddleResponse, MetaTagItem } from '../../types';
import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';
import type { ProcessingContext } from '../../core/input/create-context';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent,
	type ExportedOutput,
	type FilteredContent,
	type LocatedContent,
	type NormalizedContent,
	type RecoveredContent,
	type StageSourceReference
} from '../../core/pipeline/contracts';
import type { OrchestratorPorts } from '../../core/pipeline/orchestrator';
import { standardizeContent } from '../../standardize';
import { standardizeFootnotes } from '../../elements/footnotes';
import { recoverMathFamily } from '../recover/math';
import { recoverCodeFamily } from '../recover/code';
import { recoverMediaFamily } from '../recover/media';
import { recoverCalloutFamily } from '../recover/callouts';
import { recoverFootnoteFamily } from '../recover/footnotes';
import { deduplicateMediaImages } from '../normalize/media-resources';
import { removeSmallImages } from '../../removals/small-images';
import { removeHiddenElements } from '../../removals/hidden';
import { removeBySelector } from '../../removals/selectors';
import { removeByContentPattern, removeEyebrowLabel } from '../../removals/content-patterns';
import { removeMetadataBlock } from '../../removals/metadata-block';
import { aggregateRemovalSnapshot, createDiagnosticAggregator } from '../../diagnostics/aggregate';
import { ContentScorer } from '../../removals/scoring';

/**
 * Extractor metadata pending merge into a result produced on the
 * selector/fallback stage path (RFC-2201 Story C). Captured when the legacy
 * source adapter classifies an extractor's output, and applied to whatever
 * this pipeline invocation returns — mirroring the merge the historical
 * recursive parseInternal wrapper applied to its inner result.
 */
export interface ExtractorStageMerge {
	readonly variables: { [key: string]: string } | undefined;
	readonly extractorType: string;
}

/**
 * Content element threaded through the legacy five-step pipeline (RFC-2202
 * Story B compat adapter). `null` when find locates no main content; the
 * recover/filter/normalize ports then pass through without mutating anything
 * and export produces the sanitized-body fallback result.
 */
export type LegacyContentElement = Element | null;

/**
 * Compat-adapter input: a snapshot of everything the five legacy parseInternal
 * steps need, captured once per invocation after the extractor routing has
 * settled. Accumulators (`removalSink`, `profile`) are the same objects the
 * inline steps wrote to, so timings and debug records keep their legacy shape
 * (RFC-2203 Story C: removal records now arrive as deduplicated diagnostics
 * events projected back onto `DebugInfo.removals`); nothing here is replaced
 * while the orchestrator runs.
 */
export interface LegacyPipelineInput {
	/** Per-attempt working clone; the removal steps mutate it. */
	readonly clone: Document;
	/** Merged options: defaults + caller options + retry/extractor overrides. */
	readonly options: DefuddleOptions;
	/** Page metadata; mutated in place when a cover image upgrades `image`. */
	readonly metadata: DefuddleMetadata;
	/** Cached schema.org data (extracted before scripts are stripped). */
	readonly schemaOrgData: unknown;
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
	/** Removal diagnostics sink shared by the removal steps (RFC-2203 Story C). */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Profile accumulator returned on the success path when profiling is on. */
	readonly profile: Record<string, number>;
	/** Whether profiling is enabled (`options.profile ?? false`). */
	readonly doProfile: boolean;
	/** parseInternal start time, used for `parseTime`. */
	readonly startTime: number;
	/** Cached page meta tags attached to the result. */
	readonly pageMetaTags: MetaTagItem[];
	/** Extractor metadata merge armed on the selector/fallback path, if any. */
	readonly extractorStage: ExtractorStageMerge | undefined;
	/** Engine-internal media resources collected during recover. */
	readonly mediaResourceBridge: { inputs: readonly import('../../profile/resources').ResourceInput[] };
}

/**
 * Structural host view of the legacy extraction session. The session
 * (src/application/legacy-session.ts) implements this interface with its
 * verbatim historical helper methods; the adapters call them exactly where
 * the inline legacy steps did.
 */
export interface LegacyStageHost {
	readonly debug: boolean;
	readonly doc: Document;
	readonly sourceDoc: Document;
	readonly context: ProcessingContext;
	readonly options: DefuddleOptions;

	_log(...args: unknown[]): void;
	adoptExternalFootnotes(mainContent: Element, root: Document | Element): void;
	findMainContent(doc: Document): Element | null;
	_getSchemaText(schemaOrgData: unknown, depth?: number): string;
	_findElementBySchemaText(root: Element, schemaText: string): Element | null;
	mediaRecoverBaseUrl(): string | null;
	resolveRelativeUrls(element: Element): void;
	_removeCoverImage(body: Element, metadataImage: string): string | undefined;
	_stripUnsafeElements(body: HTMLElement | null): boolean;
	getElementSelector(element: Element): string;
	countHtmlWords(content: string): number;
	_serializeFallbackBody(): string;
	buildBodyFallbackResponse(input: LegacyPipelineInput): DefuddleResponse;
	withExtractorStageMetadata(result: DefuddleResponse, stage: ExtractorStageMerge): DefuddleResponse;
}

/**
 * Build the five legacy stage adapters as orchestrator ports. Deliberately
 * mechanical: every port body is the verbatim legacy step sequence. No main
 * content (`root === null`) reproduces the legacy early return: recover,
 * filter, and normalize pass through without touching the DOM and export
 * emits the sanitized-body fallback result. The legacy path never issues
 * skip directives, but each port's `skip` still has a defined meaning (the
 * step's mutations do not run and the content passes through untouched) so
 * the port contract stays total.
 */
export function createLegacyStagePorts(
	host: LegacyStageHost,
	input: LegacyPipelineInput
): OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse> {
	const source: StageSourceReference = {
		id: host.context.source.url ?? 'no-url',
		kind: host.context.source.urlSource
	};

	const find: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse>['find'] = {
		run: (pipeline) => {
			// Find main content
			const mainContent = pipeline.profileStep('findMainContent', (): Element | null => {
				let found: Element | null = null;
				if (pipeline.options.contentSelector) {
					found = pipeline.clone.querySelector(pipeline.options.contentSelector);
					host._log('Using contentSelector:', pipeline.options.contentSelector, found ? 'found' : 'not found');
				}
				if (!found) {
					found = host.findMainContent(pipeline.clone);
				}

				// If the selected element is inside defuddle extractor output,
				// expand to the whole container so post + comments stay together.
				if (found) {
					const defuddleAncestor = found.closest('[data-defuddle]');
					if (defuddleAncestor) {
						found = defuddleAncestor;
					}
				}

				// If we fell back to <body>, try using schema.org articleBody/text
				// to find a more specific content element within the DOM.
				if (found && found.tagName.toLowerCase() === 'body') {
					const schemaText = host._getSchemaText(pipeline.schemaOrgData);
					if (schemaText) {
						const schemaContent = host._findElementBySchemaText(pipeline.clone.body, schemaText);
						if (schemaContent) {
							host._log('Found content element via schema.org text');
							found = schemaContent;
						}
					}
				}
				return found;
			});

			return createLocatedContent(
				{
					root: mainContent,
					titleRoot: null,
					relatedRoots: [],
					confidence: mainContent ? 1 : 0,
					evidence: []
				},
				source
			);
		},
		// Skipping find locates nothing; export then emits the sanitized-body
		// fallback result, matching the legacy no-main-content path.
		skip: () =>
			createLocatedContent(
				{
					root: null,
					titleRoot: null,
					relatedRoots: [],
					confidence: 0,
					evidence: ['find-skipped']
				},
				source
			)
	};

	const recover: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse>['recover'] = {
		run: (previous) => {
			const contentElement = previous.payload.root;
			if (!contentElement) {
				return createRecoveredContent({ root: null, changes: [] }, previous);
			}
			const changes: string[] = [];

			// Remove h1-adjacent date/author metadata blocks from the content.
			// These are extracted as frontmatter but also appear in the body when a
			// wide container (e.g. <main>) is selected as the content element.
			input.profileStep('removeMetadataBlock', () => {
				if (input.metadata.published || input.metadata.author) {
					removeMetadataBlock(contentElement);
					changes.push('metadata-block');
				}
				// Remove <wbr> elements — word break opportunity hints that carry no
				// content but cause unwanted whitespace during standardization.
				contentElement.querySelectorAll('wbr').forEach(el => el.remove());
			});

			// Pull in footnote sections that live outside the main content element
			input.profileStep('adoptExternalFootnotes', () => {
				if (input.options.standardize) {
					host.adoptExternalFootnotes(contentElement, input.clone);
					changes.push('external-footnotes');
				}
			});

			// RFC-4405 Story C: run the Story B `footnote.recover` handler as an
			// independent candidate pass of the recover family, after external
			// footnote sections are adopted and before hidden-element removal.
			// The handler only marks engine-internal relations/diagnostics — it
			// never moves definitions — so the legacy standardizeFootnotes path
			// below neither double-runs nor changes existing output.
			input.profileStep('recoverFootnotes', () => {
				if (input.options.standardize) {
					recoverFootnoteFamily(contentElement, input.clone);
					changes.push('footnotes-recover');
				}
			});

			// Standardize footnotes before cleanup (CSS sidenotes use display:none)
			// RFC-4405 Story C: callouts are standardized by the unified
			// `callout.recover` handler below (replacing the legacy
			// standardizeCallouts pass) before hidden/class removals.
			input.profileStep('standardizeFootnotes', () => {
				if (input.options.standardize) {
					standardizeFootnotes(contentElement);
					changes.push('footnotes');
				}
			});

			// RFC-4405 Story C: recover the callout family through the unified
			// `callout.recover` handler before hidden-element removal and before
			// class-based removals strip `.alert`-style classes — that is when
			// the source evidence (visual class, title element, fold state) is
			// still observable and collapsed content has not been deleted by the
			// hidden filter. This replaces the legacy standardizeCallouts pass.
			input.profileStep('recoverCallouts', () => {
				if (input.options.standardize) {
					recoverCalloutFamily(contentElement, input.clone);
					changes.push('callouts');
				}
			});

			// RFC-4402 Story C: recover the math family through the unified
			// `math.recover` handler before hidden-element removal so hidden
			// semantic copies are read while they still exist. This replaces the
			// legacy math branches that used to run in standardizeElements.
			input.profileStep('recoverMath', () => {
				if (input.options.standardize) {
					recoverMathFamily(contentElement, input.clone);
					changes.push('math');
				}
			});

			// RFC-4403 Story C: recover the code family through the unified
			// `code.recover` handler before hidden-element removal and before
			// class-based removals strip highlighter classes — that is when the
			// Story A evidence (language, gutters, captions) is still observable.
			// This replaces the legacy code branches that used to run in
			// standardizeElements (codeBlockRules, wrapPreformattedCode, the
			// code > pre nesting fix and mergeAdjacentVersoCodeBlocks).
			input.profileStep('recoverCode', () => {
				if (input.options.standardize) {
					recoverCodeFamily(contentElement, input.clone);
					changes.push('code');
				}
			});

			// RFC-4404 Story C: recover the media family through the unified
			// `media.recover` handler before hidden-element removal and before
			// the `noscript` tag is stripped — that is when lazy attributes,
			// `<picture>` sources and `<noscript>` fallbacks are still
			// observable. This replaces the legacy body-level
			// `_resolveNoscriptImages` pass that used to run in parse().
			input.profileStep('recoverMedia', () => {
				if (input.options.standardize) {
					// RFC-4404 Story C regression fix: resolve recovered URLs against
					// the document `<base href>` when present (same policy as
					// `resolveRelativeUrls`), not against the raw document URL —
					// otherwise a lazy/noscript `x1.png` gets frozen against the
					// page URL instead of the base.
					const stats = recoverMediaFamily(
						contentElement,
						input.clone,
						host.mediaRecoverBaseUrl(),
					);
					input.mediaResourceBridge.inputs = stats.resourceInputs;
					changes.push('media');
				}
			});

			return createRecoveredContent({ root: contentElement, changes }, previous);
		},
		// Skipping recover leaves the located content untouched.
		skip: (previous) =>
			createRecoveredContent({ root: previous.payload.root, changes: [] }, previous)
	};

	const filter: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse>['filter'] = {
		run: (previous) => {
			const contentElement = previous.payload.root;
			if (!contentElement) {
				return createFilteredContent({ root: null, removedCount: 0 }, previous);
			}
			const removalsBefore = input.removalSink.size();

			// Remove small images
			input.profileStep('removeSmallImages', () => {
				if (input.options.removeSmallImages) {
					removeSmallImages(input.clone, input.smallImages, host.debug);
				}
			});

			// Remove hidden elements using computed styles
			input.profileStep('removeHiddenElements', () => {
				if (input.options.removeHiddenElements) {
					removeHiddenElements(input.clone, host.debug, input.removalSink);
				}
			});

			// Remove "eyebrow" category labels before selector removal — these
			// are anchored on the first <h1>, which some sites strip via class
			// (e.g. Substack's .post-title) in the selector phase.
			input.profileStep('removeEyebrowLabel', () => {
				if (input.options.removeContentPatterns) {
					removeEyebrowLabel(contentElement, input.removalSink);
				}
			});

			// Remove clutter using selectors — deterministic removal of known
			// non-content elements (nav, footer, .sidebar, etc.) by class/id.
			// Runs before scoring so the heuristic scorer sees a cleaner DOM.
			input.profileStep('removeBySelector', () => {
				if (input.options.removeExactSelectors || input.options.removePartialSelectors) {
					removeBySelector(
						input.clone,
						host.debug,
						input.options.removeExactSelectors,
						input.options.removePartialSelectors,
						contentElement,
						input.removalSink,
						input.options.removeHiddenElements === false
					);
				}
			});

			// Remove non-content blocks by scoring — heuristic removal based
			// on link density, text ratios, and navigation indicators.
			input.profileStep('removeLowScoring', () => {
				if (input.options.removeLowScoring) {
					ContentScorer.scoreAndRemove(input.clone, host.debug, input.removalSink, contentElement);
				}
			});

			// Remove elements by content patterns (read time, boilerplate, article cards)
			input.profileStep('removeByContentPattern', () => {
				if (input.options.removeContentPatterns) {
					const url = host.options.url || host.doc.URL || '';
					removeByContentPattern(contentElement, url, input.metadata.title || '', input.metadata.description || '', input.removalSink);
				}
			});

			return createFilteredContent(
				{ root: contentElement, removedCount: input.removalSink.size() - removalsBefore },
				previous
			);
		},
		// Skipping filter leaves the recovered content untouched.
		skip: (previous) =>
			createFilteredContent({ root: previous.payload.root, removedCount: 0 }, previous)
	};

	const normalize: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse>['normalize'] = {
		run: (previous) => {
			const contentElement = previous.payload.root;
			if (!contentElement) {
				return createNormalizedContent({ root: null, html: '' }, previous);
			}

			// Normalize the main content. The doc argument preserves its historical
			// value — the caller's live document — because resolveSvgColors measures
			// CSS var() colors through the live window, which working clones lack.
			// Element factories accept either document.
			input.profileStep('standardizeContent', () => {
				if (input.options.standardize) {
					standardizeContent(contentElement, input.metadata, host.sourceDoc, host.debug, input.doProfile ? input.profile : undefined);
				}
			});

			// Resolve relative URLs to absolute
			input.profileStep('resolveRelativeUrls', () => host.resolveRelativeUrls(contentElement));

			// Remove duplicate images (same alt, different resolution)
			// after all image processing and URL resolution is complete.
			// RFC-4404 Story C: the dedup policy now lives in the
			// normalize-stage resource layer and folds the recover-stage
			// resource bridge into the frozen RFC-3102 resource registry.
			deduplicateMediaImages(contentElement, input.mediaResourceBridge.inputs, host.context.source.url);
			// Remove cover/hero image that duplicates the metadata image.
			// If the content image has a higher-resolution srcset URL, upgrade metadata.
			const bestCoverUrl = host._removeCoverImage(contentElement, input.metadata.image || '');
			if (bestCoverUrl) {
				input.metadata.image = bestCoverUrl;
			}

			// The final HTML is intentionally not serialized here: export must
			// sanitize the tree first (neutralizing an unsafe root strips its
			// id/class), so this field stays empty until export runs.
			return createNormalizedContent({ root: contentElement, html: '' }, previous);
		},
		// Skipping normalize leaves the filtered content untouched.
		skip: (previous) =>
			createNormalizedContent({ root: previous.payload.root, html: '' }, previous)
	};

	const exporter: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse>['export'] = {
		run: (previous) => {
			const mainContent = previous.payload.root;
			if (!mainContent) {
				// Legacy fallback path: nothing was located, return the whole
				// sanitized body (no debug/profile fields on this branch).
				return createExportedOutput(
					{ format: 'defuddle-response', value: host.buildBodyFallbackResponse(input) },
					previous
				);
			}

			// Neutralizing an unsafe root strips the selector's id/class.
			const debugSelector = host.debug ? host.getElementSelector(mainContent) : '';

			// Strip dangerous elements and URI attributes from the final output.
			// Runs unconditionally — the pipeline steps above are all optional, so
			// this is the only guaranteed sanitization boundary on this path.
			// Safe to mutate: mainContent belongs to the clone, not the live document.
			const unsafeContentRoot = host._stripUnsafeElements(mainContent as HTMLElement);

			// Never serialize an unsafe root, even after neutralization.
			const content = unsafeContentRoot ? '' : mainContent.outerHTML;
			const endTime = Date.now();

			const result: DefuddleResponse = {
				content,
				...input.metadata,
				wordCount: host.countHtmlWords(content),
				parseTime: Math.round(endTime - input.startTime),
				metaTags: input.pageMetaTags
			};

			if (host.debug) {
				const removals = input.removalSink.snapshot();
				// RFC-3301 Story C: aggregate the removal snapshot through the
				// DOM-free diagnostic aggregator (stable key/count/order) and
				// expose it additively; the legacy `removals` projection is kept
				// unchanged. Fully lazy: nothing runs when debug is off.
				const aggregator = createDiagnosticAggregator();
				aggregateRemovalSnapshot(aggregator, removals);
				result.debug = {
					contentSelector: debugSelector,
					removals,
					diagnostics: aggregator.snapshot()
				};
			}

			if (host.options.profile) {
				result.profile = input.profile;
			}

			return createExportedOutput(
				{
					format: 'defuddle-response',
					value: input.extractorStage
						? host.withExtractorStageMetadata(result, input.extractorStage)
						: result
				},
				previous
			);
		},
		// Skipping export cannot serialize the content element; emit the
		// sanitized-body fallback result instead. (Legacy never skips.)
		skip: (previous) =>
			createExportedOutput(
				{ format: 'defuddle-response', value: host.buildBodyFallbackResponse(input) },
				previous
			)
	};

	return { find, recover, filter, normalize, export: exporter };
}
