/**
 * Legacy projection owned by the application boundary (RFC-6201 Story B).
 *
 * Stage ports emit canonical payloads only. This module is the sole remaining
 * application-owned conversion back to `DefuddleResponse` for the historical
 * facade while synchronous session migration is still in progress.
 */

import type { DebugInfo, DebugRemoval, DefuddleMetadata, DefuddleResponse, MetaTagItem } from '../types';
import type { CanonicalStageExport } from './contracts/canonical-extraction';

export interface LegacyProjectionContext {
	readonly metadata: DefuddleMetadata;
	readonly pageMetaTags: MetaTagItem[];
}

export function projectCanonicalStageToLegacy(
	canonical: CanonicalStageExport,
	input: LegacyProjectionContext,
): DefuddleResponse {
	const output: DefuddleResponse = {
		content: canonical.contentHtml,
		...input.metadata,
		title: canonical.metadata.title,
		description: canonical.metadata.description,
		author: canonical.metadata.author,
		published: canonical.metadata.published,
		site: canonical.metadata.site,
		language: canonical.metadata.language ?? input.metadata.language,
		wordCount: canonical.observability.wordCount,
		parseTime: canonical.observability.parseMs,
		metaTags: input.pageMetaTags,
		...(canonical.extractorType !== undefined ? { extractorType: canonical.extractorType } : {}),
		...(canonical.variables !== undefined ? { variables: { ...canonical.variables } } : {}),
	};
	const observation = canonical.observability;
	if (observation.contentSelector !== undefined || observation.removals !== undefined || observation.diagnostics !== undefined) {
		const removals: DebugRemoval[] = (observation.removals ?? []).map((removal) => ({ ...removal }));
		const debug: DebugInfo = {
			contentSelector: observation.contentSelector ?? '',
			removals,
			...(observation.diagnostics !== undefined ? { diagnostics: observation.diagnostics } : {}),
		};
		output.debug = debug;
	}
	if (observation.profile !== undefined) output.profile = { ...observation.profile };
	return output;
}

/**
 * Transitional adapter for the few attempt branches that still assemble a
 * legacy response before the canonical attempt API is fully migrated.
 */
export function projectLegacyResponseToCanonicalStage(
	response: DefuddleResponse,
): CanonicalStageExport {
	return {
		contentHtml: response.content,
		metadata: {
			title: response.title,
			description: response.description,
			author: response.author,
			published: response.published,
			site: response.site,
			language: response.language,
		},
		...(response.extractorType !== undefined ? { extractorType: response.extractorType } : {}),
		...(response.variables !== undefined ? { variables: { ...response.variables } } : {}),
		observability: {
			wordCount: response.wordCount,
			parseMs: response.parseTime,
			...(response.debug?.contentSelector !== undefined ? { contentSelector: response.debug.contentSelector } : {}),
			...(response.debug?.removals !== undefined ? { removals: response.debug.removals } : {}),
			...(response.debug?.diagnostics !== undefined ? { diagnostics: response.debug.diagnostics } : {}),
			...(response.profile !== undefined ? { profile: response.profile } : {}),
		},
	};
}
