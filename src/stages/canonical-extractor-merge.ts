/**
 * RFC-6201: DOM-free extractor-stage merge into a canonical stage export.
 *
 * Extractor-owned metadata (`extractorStage`) is applied to whatever the
 * selector/fallback stage path produced, mirroring the merge the historical
 * recursive attempt wrapper applied to its inner result. Pure projection over
 * the `CanonicalStageExport` contract; no DOM or session dependencies.
 */

import type { CanonicalStageExport } from '../application/contracts/canonical-extraction';

/**
 * Extractor metadata pending merge into a result produced on the
 * selector/fallback stage path. Captured when the source adapter classifies
 * an extractor's output.
 */
export interface ExtractorStageMerge {
	readonly variables: { [key: string]: string } | undefined;
	readonly extractorType: string;
}

/** Standard variables already mapped onto top-level metadata fields. */
const STANDARD_VARIABLE_KEYS = new Set([
	'title',
	'author',
	'published',
	'site',
	'description',
	'image',
	'language',
]);

/**
 * Filter extractor variables to only include custom ones
 * (exclude standard fields that are already mapped to top-level properties).
 * Returns `undefined` when `variables` is undefined or contains no custom
 * keys; otherwise returns a new object in source iteration order. Pure and
 * DOM-free.
 */
export function getCustomExtractorVariables(
	variables: { [key: string]: string } | undefined
): { [key: string]: string } | undefined {
	if (!variables) return undefined;
	const custom: { [key: string]: string } = {};
	let hasCustom = false;
	for (const [key, value] of Object.entries(variables)) {
		if (!STANDARD_VARIABLE_KEYS.has(key)) {
			custom[key] = value;
			hasCustom = true;
		}
	}
	return hasCustom ? custom : undefined;
}

/**
 * Merge extractor-owned metadata into a canonical stage payload:
 * - truthy `stage.variables` title/description/author/published/site/language
 *   override the existing metadata; missing/empty values retain it;
 * - `extractorType` is set from the stage;
 * - `variables` keeps only custom keys and is omitted when there are none;
 * - every other field (including observability) is preserved by shallow copy.
 */
export function mergeExtractorStageCanonical(
	result: CanonicalStageExport,
	stage: ExtractorStageMerge
): CanonicalStageExport {
	const variables = getCustomExtractorVariables(stage.variables);
	return {
		...result,
		metadata: {
			...result.metadata,
			title: stage.variables?.title || result.metadata.title,
			description: stage.variables?.description || result.metadata.description,
			author: stage.variables?.author || result.metadata.author,
			published: stage.variables?.published || result.metadata.published,
			site: stage.variables?.site || result.metadata.site,
			language: stage.variables?.language || result.metadata.language,
			image: stage.variables?.image || result.metadata.image,
		},
		extractorType: stage.extractorType,
		...(variables ? { variables } : {}),
	};
}
