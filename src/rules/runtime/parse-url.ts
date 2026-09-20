/**
 * RFC-4303 Story A — pure URL string parser producing `UrlQuery`.
 *
 * Structured-URL strategy without host globals: no `new URL`, no `fetch`,
 * no DOM. The parser is a total, never-throwing function over plain
 * strings and only understands the shapes the URL index needs:
 * `scheme://[userinfo@]host[:port][/path][?query][#fragment]`.
 *
 * Internationalized domains are compared with a pure-string policy: hosts
 * are Unicode case-folded via ASCII-lowercasing and compared literally;
 * `xn--` labels are opaque (no punycode transcoding, no network lookups).
 *
 * No `any`, no type-escape assertions, no metaprogramming, no dynamic
 * imports. Accepted results are deeply frozen.
 */

import type { UrlParseError, UrlParseResult, UrlQuery } from './contracts';

function fail(reason: UrlParseError['reason']): UrlParseResult {
	return { ok: false, error: Object.freeze({ reason }) };
}

/** Scheme must be `letter (letter|digit|'+'|'-'|'.')*` before `://`. */
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*$/;

/**
 * One host label: ASCII letters/digits/hyphen/underscore, or any
 * non-ASCII code point ≥ U+00A1 (internationalized labels compared
 * literally). Rejects wildcards, percent signs, and separators.
 */
const HOST_LABEL_RE = /^[a-z0-9_\u00A1-\uFFFF-]+$/u;

/** Bracketed IPv6 literal: hex digits, colons, and dots only. */
const IPV6_RE = /^[0-9a-f:.]+$/;

/** True when the string contains a C0/C1 control character or whitespace. */
function hasWhitespaceOrControl(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		const isControl = code < 0x20 || code === 0x7f;
		const isSpace = code === 0x20 || code === 0xa0;
		if (isControl || isSpace) return true;
	}
	return false;
}

/** Validate a dot-separated host (already lowercased, no brackets). */
function isValidHost(host: string): boolean {
	if (host.length === 0 || host.length > 253) return false;
	if (host.startsWith('.') || host.endsWith('.')) return false;
	if (host.includes('%')) return false;
	const labels = host.split('.');
	for (let i = 0; i < labels.length; i++) {
		const label = labels[i];
		if (label === undefined || label.length === 0 || label.length > 63) return false;
		if (!HOST_LABEL_RE.test(label)) return false;
	}
	return true;
}

/**
 * Parse a URL string into a frozen {@link UrlQuery}. Never throws; every
 * rejection is a frozen `UrlParseError`.
 */
export function parseUrlQuery(input: unknown): UrlParseResult {
	if (typeof input !== 'string') return fail('not-a-string');
	if (input.length === 0) return fail('empty');
	if (hasWhitespaceOrControl(input)) return fail('control-character');

	const schemeEnd = input.indexOf('://');
	if (schemeEnd <= 0) return fail('no-scheme');
	const scheme = input.slice(0, schemeEnd);
	if (!SCHEME_RE.test(scheme)) return fail('invalid-scheme');

	const rest = input.slice(schemeEnd + 3);
	const authorityEnd = (() => {
		const slash = rest.indexOf('/');
		const question = rest.indexOf('?');
		const hash = rest.indexOf('#');
		let end = rest.length;
		if (slash !== -1 && slash < end) end = slash;
		if (question !== -1 && question < end) end = question;
		if (hash !== -1 && hash < end) end = hash;
		return end;
	})();
	const authority = rest.slice(0, authorityEnd);
	if (authority.length === 0) return fail('missing-host');

	// Strip userinfo (everything up to the last '@' in the authority).
	const atSign = authority.lastIndexOf('@');
	const hostPort = atSign === -1 ? authority : authority.slice(atSign + 1);
	if (hostPort.length === 0) return fail('missing-host');

	let host: string;
	if (hostPort.startsWith('[')) {
		// IPv6 literal: must be bracketed and closed before any port.
		const close = hostPort.indexOf(']');
		if (close === -1) return fail('invalid-host');
		host = hostPort.slice(1, close).toLowerCase();
		const after = hostPort.slice(close + 1);
		if (after.length > 0) {
			if (!after.startsWith(':')) return fail('invalid-host');
			if (!/^[0-9]+$/.test(after.slice(1))) return fail('invalid-port');
		}
		if (!host.includes(':') || !IPV6_RE.test(host)) return fail('invalid-host');
	} else {
		const colon = hostPort.lastIndexOf(':');
		const hasMultipleColons = hostPort.indexOf(':') !== colon;
		if (colon !== -1 && hasMultipleColons) return fail('invalid-host');
		host = colon === -1 ? hostPort : hostPort.slice(0, colon);
		if (colon !== -1 && !/^[0-9]+$/.test(hostPort.slice(colon + 1))) {
			return fail('invalid-port');
		}
		host = host.toLowerCase();
		if (!isValidHost(host)) return fail('invalid-host');
	}

	// Path: from the first '/' after the authority, up to '?' or '#'.
	let path = '/';
	if (authorityEnd < rest.length && rest.charCodeAt(authorityEnd) === 0x2f /* '/' */) {
		let end = rest.length;
		const question = rest.indexOf('?', authorityEnd);
		const hash = rest.indexOf('#', authorityEnd);
		if (question !== -1 && question < end) end = question;
		if (hash !== -1 && hash < end) end = hash;
		path = rest.slice(authorityEnd, end);
	}

	const value: UrlQuery = Object.freeze({ host, path });
	return { ok: true, value };
}
