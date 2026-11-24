import type { RuleIssue, SiteRule } from './contracts';

const MAX_RULES = 128;
const MAX_SELECTORS = 64;
const MAX_STRING_LENGTH = 2048;
const MATCH_FIELDS = ['hostnames', 'pathPrefixes', 'requiredSelectors', 'forbiddenSelectors'];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		&& (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
		&& Object.values(Object.getOwnPropertyDescriptors(value)).every(descriptor => 'value' in descriptor);
}

function isDataArray(value: unknown): value is unknown[] {
	return Array.isArray(value)
		&& Object.values(Object.getOwnPropertyDescriptors(value)).every(descriptor => 'value' in descriptor);
}

/** Validate and copy untrusted host data before any parsing or DOM ownership. */
export function validateSiteRules(input: unknown):
	| { readonly ok: true; readonly rules: readonly SiteRule[] }
	| { readonly ok: false; readonly issue: RuleIssue } {
	const invalid = (path: string, message: string) => ({
		ok: false as const,
		issue: Object.freeze({ code: 'rule-invalid', path: `/options/rules${path}`, message }),
	});
	const rules: SiteRule[] = [];
	const ids = new Set<string>();
	try {
		if (!isDataArray(input) || input.length > MAX_RULES) return invalid('', `rules must be an array of at most ${MAX_RULES} entries`);
		for (let index = 0; index < input.length; index++) {
			const rule: unknown = input[index];
			const path = `/${index}`;
			if (!isRecord(rule) || Object.keys(rule).some(key => !['id', 'match', 'content', 'remove'].includes(key))) return invalid(path, 'unknown rule field or invalid rule object');
			if (typeof rule.id !== 'string' || !/^[a-z][a-z0-9.-]{0,127}$/.test(rule.id) || ids.has(rule.id)) return invalid(`${path}/id`, 'rule ids must be unique lowercase identifiers');
			ids.add(rule.id);
			const match = rule.match;
			if (!isRecord(match) || Object.keys(match).length === 0 || Object.keys(match).some(key => !MATCH_FIELDS.includes(key))) return invalid(`${path}/match`, 'match requires at least one supported condition');
			const copied: Record<string, readonly string[]> = {};
			for (const [key, value] of [...Object.entries(match), ...Object.entries(rule).filter(([key]) => (key === 'content' || key === 'remove') && rule[key] !== undefined)]) {
				const fieldPath = `${path}/${MATCH_FIELDS.includes(key) ? 'match/' : ''}${key}`;
				if (!isDataArray(value) || value.length === 0 || value.length > MAX_SELECTORS) return invalid(fieldPath, 'conditions and actions must be nonempty string arrays');
				const list: string[] = [];
				for (const item of value) {
					if (typeof item !== 'string' || item.trim() === '' || item.length > MAX_STRING_LENGTH) return invalid(fieldPath, 'expected a bounded nonempty string');
					if (key === 'hostnames' && !/^(\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(item)) return invalid(fieldPath, 'hostname must be exact or start with *.');
					if (key === 'pathPrefixes' && !item.startsWith('/')) return invalid(fieldPath, 'path prefixes must start with /');
					list.push(key === 'hostnames' ? item.toLowerCase() : item);
				}
				copied[key] = Object.freeze(list);
			}
			if (rule.content === undefined && rule.remove === undefined) return invalid(path, 'a rule must select content or remove elements');
			rules.push(Object.freeze({
				id: rule.id,
				match: Object.freeze(Object.fromEntries(MATCH_FIELDS.filter(key => copied[key] !== undefined).map(key => [key, copied[key]]))),
				...(copied.content === undefined ? {} : { content: copied.content }),
				...(copied.remove === undefined ? {} : { remove: copied.remove }),
			}));
		}
		return { ok: true, rules: Object.freeze(rules) };
	} catch {
		return invalid('', 'rules must contain plain data');
	}
}

/** Syntax is owned by the injected parser; validate even currently unmatched rules. */
export function validateRuleSelectors(
	rules: readonly SiteRule[],
	probe: (selector: string) => unknown,
): RuleIssue | undefined {
	for (const [index, rule] of rules.entries()) {
		const fields = [
			['content', rule.content], ['remove', rule.remove],
			['match/requiredSelectors', rule.match.requiredSelectors],
			['match/forbiddenSelectors', rule.match.forbiddenSelectors],
		] as const;
		for (const [field, selectors] of fields) {
			for (const [selectorIndex, selector] of (selectors ?? []).entries()) {
				try { probe(selector); } catch {
					return Object.freeze({
						code: 'rule-selector-invalid', path: `/options/rules/${index}/${field}/${selectorIndex}`,
						message: 'selector is not supported by the supplied DOM parser',
					});
				}
			}
		}
	}
	return undefined;
}
