import { getString, isRecord } from '../../../src/utils/unknown';

/**
 * Canonical `/api/parse` contract (RFC-6201 Story D): the worker returns the
 * serializable public `ReadResult` only — `{status, profile, diagnostics}`
 * on success, `{status, error, issues}` on failure. Legacy response fields
 * (`content`, `contentHtml`, `wordCount`, …) are never read or produced.
 */

/** Structural mirror of one canonical diagnostic/issue entry. */
export interface ParseIssue {
	readonly [key: string]: unknown;
}

/** Structural mirror of the canonical validated Document Profile. */
export interface ParseProfile {
	readonly [key: string]: unknown;
}

/** A successful parse: the validated profile plus read diagnostics. */
export interface ParseSuccess {
	readonly status: 'success';
	readonly profile: ParseProfile;
	readonly diagnostics: readonly ParseIssue[];
}

/** A failed parse: a structured error plus queryable issues. */
export interface ParseFailure {
	readonly status: 'failure';
	readonly error: { readonly code: string; readonly message: string };
	readonly issues: readonly ParseIssue[];
}

export type ParseResult = ParseSuccess | ParseFailure;

function isIssueArray(value: unknown): value is readonly ParseIssue[] {
	return Array.isArray(value) && value.every(item => isRecord(item));
}

function isParseSuccess(value: unknown): value is ParseSuccess {
	return isRecord(value) && isRecord(value.profile) && isIssueArray(value.diagnostics);
}

function isParseFailure(value: unknown): value is ParseFailure {
	if (!isRecord(value) || !isRecord(value.error)) return false;
	if (typeof value.error.code !== 'string' || typeof value.error.message !== 'string') return false;
	return isIssueArray(value.issues);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
	return Object.keys(value).every(key => keys.includes(key));
}

/** Fail-closed validation of the canonical `/api/parse` response shape. */
export function isParseResult(value: unknown): value is ParseResult {
	if (!isRecord(value)) return false;
	if (value.status === 'success') return hasOnlyKeys(value, ['status', 'profile', 'diagnostics']) && isParseSuccess(value);
	if (value.status === 'failure') return hasOnlyKeys(value, ['status', 'error', 'issues']) && isParseFailure(value);
	return false;
}

export type ParseState = 'idle' | 'loading' | 'success' | 'error';

export function createParser(callbacks: {
	onResult: (result: ParseSuccess | null) => void;
	onState: (state: ParseState, message?: string) => void;
}, request: typeof fetch = fetch) {
	let revision = 0;
	let controller: AbortController | undefined;
	function cancel() {
		revision++;
		controller?.abort();
		controller = undefined;
	}
	function clear() {
		cancel();
		callbacks.onResult(null);
		callbacks.onState('idle');
	}
	async function parse(html: string) {
		cancel();
		if (!html.trim()) { clear(); return; }
		const current = revision;
		controller = new AbortController();
		callbacks.onState('loading');
		try {
			const response = await request('/api/parse', {
				method: 'POST', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ html }), signal: controller.signal,
			});
			if (!response.ok) {
				const text = await response.text();
				let message = text;
				try {
					const errorBody: unknown = JSON.parse(text);
					message = getString(errorBody, 'error') || text;
				} catch { /* Plain-text errors are also supported. */ }
				throw new Error(message || `Parsing failed (${response.status}).`);
			}
			const result: unknown = await response.json();
			if (!isParseResult(result)) throw new Error('The server returned an invalid result.');
			if (current !== revision) return;
			if (result.status === 'failure') {
				// Canonical failure: surface the structured error message to the user.
				callbacks.onResult(null);
				callbacks.onState('error', result.error.message || result.error.code);
			} else {
				callbacks.onResult(result);
				callbacks.onState('success');
			}
		} catch (error) {
			if (current !== revision) return;
			callbacks.onResult(null);
			callbacks.onState('error', error instanceof Error ? error.message : 'Unable to parse HTML.');
		} finally {
			if (current === revision) controller = undefined;
		}
	}
	return { parse, clear, cancel };
}
