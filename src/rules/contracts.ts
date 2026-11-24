/** Rules contain data only. Order is explicit: first available content wins. */
export interface SiteRule {
	readonly id: string;
	readonly match: {
		readonly hostnames?: readonly string[];
		readonly pathPrefixes?: readonly string[];
		readonly requiredSelectors?: readonly string[];
		readonly forbiddenSelectors?: readonly string[];
	};
	readonly content?: readonly string[];
	readonly remove?: readonly string[];
}

export interface ResolvedSiteRules {
	readonly ids: readonly string[];
	readonly contentSelector?: string;
	readonly remove: readonly string[];
	readonly missingContent: readonly string[];
}

export interface RuleIssue {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}
