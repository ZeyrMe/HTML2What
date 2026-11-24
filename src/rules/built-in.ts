import type { SiteRule } from './contracts';

/** Selector data shared with the metadata-bearing LeetCode source adapter. */
export const LEETCODE_RULE: SiteRule = Object.freeze({
	id: 'builtin.leetcode',
	match: Object.freeze({ requiredSelectors: Object.freeze(['[data-track-load="description_content"]']) }),
	content: Object.freeze(['[data-track-load="description_content"]']),
});
