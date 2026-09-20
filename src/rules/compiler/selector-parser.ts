/**
 * RFC-4302 Story B — structured CSS selector parser (DOM-free, total).
 *
 * Selectors are validated by a real hand-written scanner + recursive-descent
 * parser over the accepted selector subset — never by string regex
 * approximation (RFC-4302 decision). The parser produces a frozen,
 * data-only syntax tree per selector; it never consults a DOM, a selector
 * engine, or any host global, so it can run in Node/CI standalone.
 *
 * Accepted subset (closed, deterministic):
 * - comma-separated selector lists;
 * - compound selectors joined by descendant / `>` / `+` / `~` combinators;
 * - type selectors, universal `*`, `#id`, `.class`;
 * - attribute selectors `[attr]`, `[attr=v]`, `[attr op v]` with the closed
 *   operator set `=`, `^=`, `$=`, `*=`, `~=`, `|=` and quoted or identifier
 *   values;
 * - a closed set of structural pseudo-classes without arguments
 *   (`:first-child`, `:last-child`, `:only-child`, `:first-of-type`,
 *   `:last-of-type`, `:only-of-type`, `:root`, `:empty`).
 *
 * Rejected: empty/whitespace selectors, empty compounds (`.` alone,
 * `a > .b` style fragments missing a side), leading/trailing combinators,
 * pseudo-elements (`::before`), functional pseudo-classes (`:has(…)`,
 * `:not(…)`, `:nth-child(…)`), escape sequences, namespaces (`|`),
 * non-ASCII and control characters, and every non-string value. Functional
 * pseudo-classes are rejected so a rule can never smuggle executable or
 * engine-dependent selector behavior past the compiler boundary.
 *
 * Module constraints:
 * - Pure and DOM-free; no imports at all, no host globals, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: never throws; every result is deeply frozen plain data.
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Why a selector was rejected. */
export type SelectorParseReason =
	| 'not-a-string'
	| 'empty'
	| 'unexpected-character'
	| 'empty-compound'
	| 'misplaced-combinator'
	| 'trailing-combinator'
	| 'unsupported-escape'
	| 'pseudo-element'
	| 'unsupported-pseudo'
	| 'invalid-attribute'
	| 'unterminated-attribute';

/** One frozen selector parse error; `position` is the character index. */
export interface SelectorParseError {
	readonly reason: SelectorParseReason;
	readonly position?: number;
}

/** Discriminated parse result. */
export type SelectorParseResult =
	| { readonly ok: true; readonly value: ParsedSelectorList }
	| { readonly ok: false; readonly error: SelectorParseError };

// ---------------------------------------------------------------------------
// Syntax tree (frozen data)
// ---------------------------------------------------------------------------

/** Closed attribute-match operator set. */
export type AttributeOperator = '=' | '^=' | '$=' | '*=' | '~=' | '|=';

/** One parsed attribute selector. */
export interface ParsedAttributeSelector {
	readonly name: string;
	readonly operator?: AttributeOperator;
	readonly value?: string;
	/** Whether the value was a quoted string (vs. a bare identifier). */
	readonly quoted: boolean;
}

/**
 * One parsed compound selector. `typeSelector`/`universal` are mutually
 * exclusive and, when present, are the first simple selector; the lists
 * preserve declaration order.
 */
export interface ParsedCompoundSelector {
	readonly typeSelector?: string;
	readonly universal?: true;
	readonly ids: readonly string[];
	readonly classes: readonly string[];
	readonly attributes: readonly ParsedAttributeSelector[];
	readonly pseudoClasses: readonly string[];
}

/** Combinator joining two compounds. */
export type SelectorCombinator = 'descendant' | 'child' | 'adjacent' | 'sibling';

/** One compound with the combinator that precedes it (`null` on the first). */
export interface CompoundWithCombinator {
	readonly combinator: SelectorCombinator | null;
	readonly compound: ParsedCompoundSelector;
}

/** One complex selector (compound + combinators), e.g. `div > a.x`. */
export interface ParsedComplexSelector {
	readonly parts: readonly CompoundWithCombinator[];
}

/** A full comma-separated selector list, parsed. */
export interface ParsedSelectorList {
	readonly selectors: readonly ParsedComplexSelector[];
}

// ---------------------------------------------------------------------------
// Character classes (closed ASCII subset)
// ---------------------------------------------------------------------------

/** Closed set of argument-less structural pseudo-classes. */
const PSEUDO_CLASSES: ReadonlySet<string> = new Set([
	'first-child',
	'last-child',
	'only-child',
	'first-of-type',
	'last-of-type',
	'only-of-type',
	'root',
	'empty'
]);

function isNameStart(ch: string): boolean {
	return (
		(ch >= 'a' && ch <= 'z') ||
		(ch >= 'A' && ch <= 'Z') ||
		ch === '_'
	);
}

function isNameChar(ch: string): boolean {
	return isNameStart(ch) || (ch >= '0' && ch <= '9') || ch === '-';
}

function isWhitespace(ch: string): boolean {
	return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function isCombinatorChar(ch: string): boolean {
	return ch === '>' || ch === '+' || ch === '~';
}

const ATTRIBUTE_OPERATORS: readonly string[] = ['~=', '^=', '$=', '*=', '|=', '='];

// ---------------------------------------------------------------------------
// Cursor helpers
// ---------------------------------------------------------------------------

interface Cursor {
	readonly source: string;
	index: number;
}

function peek(c: Cursor, offset?: number): string | undefined {
	const i = c.index + (offset ?? 0);
	return i < c.source.length ? c.source[i] : undefined;
}

function skipWhitespace(c: Cursor): void {
	while (c.index < c.source.length && isWhitespace(c.source[c.index] ?? '')) {
		c.index++;
	}
}

function fail(
	reason: SelectorParseReason,
	position: number
): { ok: false; error: SelectorParseError } {
	return { ok: false, error: Object.freeze({ reason, position }) };
}

/** Read an identifier at the cursor; `undefined` when none starts here. */
function readName(c: Cursor): string | undefined {
	const start = c.index;
	const ch = peek(c);
	if (ch === undefined || !isNameStart(ch)) {
		return undefined;
	}
	c.index++;
	let end = c.index;
	while (end < c.source.length) {
		const current = c.source[end];
		if (current === undefined || !isNameChar(current)) break;
		end++;
	}
	c.index = end;
	return c.source.slice(start, end);
}

// ---------------------------------------------------------------------------
// Attribute selector
// ---------------------------------------------------------------------------

function parseAttributeSelector(
	c: Cursor
): { ok: true; value: ParsedAttributeSelector } | { ok: false; error: SelectorParseError } {
	const openPosition = c.index;
	c.index++; // consume '['
	skipWhitespace(c);
	const name = readName(c);
	if (name === undefined) {
		return fail('invalid-attribute', openPosition);
	}
	skipWhitespace(c);

	if (peek(c) === ']') {
		c.index++;
		return {
			ok: true,
			value: Object.freeze({ name, quoted: false })
		};
	}

	// Operator: one of ~= ^= $= *= |= = (match longer forms first).
	let operator: AttributeOperator | undefined;
	let matched = false;
	for (const candidate of ATTRIBUTE_OPERATORS) {
		if (c.source.startsWith(candidate, c.index)) {
			operator = candidate as AttributeOperator;
			c.index += candidate.length;
			matched = true;
			break;
		}
	}
	if (!matched) {
		return fail('invalid-attribute', openPosition);
	}

	skipWhitespace(c);
	const valueStart = peek(c);
	if (valueStart === undefined) {
		return fail('unterminated-attribute', openPosition);
	}
	let value: string;
	let quoted = false;
	if (valueStart === '"' || valueStart === "'") {
		quoted = true;
		const quote = valueStart;
		c.index++;
		const start = c.index;
		let end = start;
		while (end < c.source.length) {
			const current = c.source[end];
			if (current === undefined) break;
			if (current === '\\') {
				return fail('unsupported-escape', end);
			}
			if (current === quote) break;
			if (isWhitespace(current)) {
				return fail('invalid-attribute', end);
			}
			end++;
		}
		if (end >= c.source.length || c.source[end] !== quote) {
			return fail('unterminated-attribute', openPosition);
		}
		value = c.source.slice(start, end);
		c.index = end + 1;
	} else {
		const bare = readName(c);
		if (bare === undefined) {
			return fail('invalid-attribute', c.index);
		}
		value = bare;
	}

	skipWhitespace(c);
	if (peek(c) !== ']') {
		return fail('unterminated-attribute', openPosition);
	}
	c.index++;
	const parsed: ParsedAttributeSelector = Object.freeze({
		name,
		operator,
		value,
		quoted
	});
	return { ok: true, value: parsed };
}

// ---------------------------------------------------------------------------
// Compound selector
// ---------------------------------------------------------------------------

function parseCompound(
	c: Cursor
): { ok: true; value: ParsedCompoundSelector } | { ok: false; error: SelectorParseError } {
	const ids: string[] = [];
	const classes: string[] = [];
	const attributes: ParsedAttributeSelector[] = [];
	const pseudoClasses: string[] = [];
	let typeSelector: string | undefined;
	let universal: true | undefined;

	for (;;) {
		const position = c.index;
		const ch = peek(c);
		if (
			ch === undefined ||
			isWhitespace(ch) ||
			ch === ',' ||
			isCombinatorChar(ch)
		) {
			break;
		}
		if (ch === '*') {
			if (typeSelector !== undefined || universal !== undefined) {
				return fail('unexpected-character', position);
			}
			universal = true;
			c.index++;
			continue;
		}
		if (isNameStart(ch)) {
			if (typeSelector !== undefined || universal !== undefined) {
				return fail('unexpected-character', position);
			}
			const name = readName(c);
			if (name === undefined) {
				return fail('unexpected-character', position);
			}
			typeSelector = name;
			continue;
		}
		if (ch === '#') {
			c.index++;
			const name = readName(c);
			if (name === undefined) {
				return fail('unexpected-character', position);
			}
			ids.push(name);
			continue;
		}
		if (ch === '.') {
			c.index++;
			const name = readName(c);
			if (name === undefined) {
				return fail('unexpected-character', position);
			}
			classes.push(name);
			continue;
		}
		if (ch === '[') {
			const attribute = parseAttributeSelector(c);
			if (!attribute.ok) return attribute;
			attributes.push(attribute.value);
			continue;
		}
		if (ch === ':') {
			if (peek(c, 1) === ':') {
				return fail('pseudo-element', position);
			}
			c.index++;
			const name = readName(c);
			if (name === undefined) {
				return fail('unexpected-character', position);
			}
			if (!PSEUDO_CLASSES.has(name)) {
				return fail('unsupported-pseudo', position);
			}
			if (peek(c) === '(') {
				return fail('unsupported-pseudo', position);
			}
			pseudoClasses.push(name);
			continue;
		}
		if (ch === '\\') {
			return fail('unsupported-escape', position);
		}
		return fail('unexpected-character', position);
	}

	if (
		typeSelector === undefined &&
		universal === undefined &&
		ids.length === 0 &&
		classes.length === 0 &&
		attributes.length === 0 &&
		pseudoClasses.length === 0
	) {
		return fail('empty-compound', c.index);
	}

	const compound: ParsedCompoundSelector = Object.freeze({
		...(typeSelector !== undefined ? { typeSelector } : {}),
		...(universal !== undefined ? { universal } : {}),
		ids: Object.freeze(ids),
		classes: Object.freeze(classes),
		attributes: Object.freeze(attributes),
		pseudoClasses: Object.freeze(pseudoClasses)
	});
	return { ok: true, value: compound };
}

// ---------------------------------------------------------------------------
// Complex selector
// ---------------------------------------------------------------------------

function parseComplexSelector(
	c: Cursor
): { ok: true; value: ParsedComplexSelector } | { ok: false; error: SelectorParseError } {
	const parts: CompoundWithCombinator[] = [];
	let pendingCombinator: SelectorCombinator | null = null;

	for (;;) {
		skipWhitespace(c);
		const position = c.index;
		const ch = peek(c);
		if (ch === undefined || ch === ',') {
			return fail('empty-compound', position);
		}
		if (isCombinatorChar(ch)) {
			return fail('misplaced-combinator', position);
		}

		const compound = parseCompound(c);
		if (!compound.ok) return compound;
		parts.push(
			Object.freeze({
				combinator: pendingCombinator,
				compound: compound.value
			})
		);
		pendingCombinator = null;

		const beforeWhitespace = c.index;
		skipWhitespace(c);
		const hadWhitespace = c.index > beforeWhitespace;
		const next = peek(c);

		if (next === undefined || next === ',') {
			break;
		}
		if (isCombinatorChar(next)) {
			pendingCombinator =
				next === '>'
					? 'child'
					: next === '+'
						? 'adjacent'
						: 'sibling';
			c.index++;
			skipWhitespace(c);
			const after = peek(c);
			if (after === undefined || after === ',') {
				return fail('trailing-combinator', c.index);
			}
			continue;
		}
		if (hadWhitespace) {
			pendingCombinator = 'descendant';
			continue;
		}
		// parseCompound only stops at whitespace, combinators, ',' or end,
		// so this branch is unreachable for well-formed scanner states.
		return fail('unexpected-character', c.index);
	}

	return {
		ok: true,
		value: Object.freeze({ parts: Object.freeze(parts) })
	};
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse one selector string (a full comma-separated list) into a frozen,
 * data-only syntax tree. Accepts only the documented CSS subset; rejects
 * empty, malformed, pseudo-element, functional, escaped, or non-ASCII
 * selectors and every non-string value. Never throws.
 */
export function parseSelector(input: unknown): SelectorParseResult {
	try {
		return parseSelectorUnchecked(input);
	} catch {
		return fail('not-a-string', 0);
	}
}

function parseSelectorUnchecked(input: unknown): SelectorParseResult {
	if (typeof input !== 'string') {
		return fail('not-a-string', 0);
	}
	const c: Cursor = { source: input, index: 0 };
	skipWhitespace(c);
	if (c.index >= c.source.length) {
		return fail('empty', 0);
	}

	const selectors: ParsedComplexSelector[] = [];
	for (;;) {
		const complex = parseComplexSelector(c);
		if (!complex.ok) return complex;
		selectors.push(complex.value);
		skipWhitespace(c);
		const next = peek(c);
		if (next === undefined) {
			break;
		}
		if (next !== ',') {
			return fail('unexpected-character', c.index);
		}
		c.index++;
	}

	return {
		ok: true,
		value: Object.freeze({ selectors: Object.freeze(selectors) })
	};
}
