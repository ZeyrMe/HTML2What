import type { ResolvedSiteRules, SiteRule } from './contracts';

/** The host supplies selector probes; matching never imports a DOM library. */
export function resolveSiteRules(
	rules: readonly SiteRule[],
	url: string,
	hasSelector: (selector: string) => boolean,
): ResolvedSiteRules {
	const parsed = new URL(url);
	const ids: string[] = [];
	const remove = new Set<string>();
	const missingContent: string[] = [];
	let contentSelector: string | undefined;
	for (const rule of rules) {
		const match = rule.match;
		if (match.hostnames && !match.hostnames.some(host => host.startsWith('*.')
			? parsed.hostname.endsWith(host.slice(1))
			: parsed.hostname === host)) continue;
		if (match.pathPrefixes && !match.pathPrefixes.some(prefix => parsed.pathname.startsWith(prefix))) continue;
		if (match.requiredSelectors && !match.requiredSelectors.every(hasSelector)) continue;
		if (match.forbiddenSelectors?.some(hasSelector)) continue;
		const selected = rule.content?.find(hasSelector);
		if (rule.content && selected === undefined) missingContent.push(rule.id);
		// A stale content-only rule must not suppress source adapters or retries.
		if (selected === undefined && rule.remove === undefined) continue;
		ids.push(rule.id);
		contentSelector ??= selected;
		for (const selector of rule.remove ?? []) remove.add(selector);
	}
	return Object.freeze({
		ids: Object.freeze(ids),
		...(contentSelector === undefined ? {} : { contentSelector }),
		remove: Object.freeze([...remove]),
		missingContent: Object.freeze(missingContent),
	});
}
