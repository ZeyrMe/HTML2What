/**
 * RFC-4302 Story C — conflict/override graph validation.
 *
 * Accepts a Story A {@link RuleCompileUnit} or a Story B
 * {@link LinkedCompileUnit} (either shape of the already compiled rule set)
 * and validates the conflict/override graph DOM-free:
 *
 * - duplicate rule ids → fatal (upstream compilation already rejects them;
 *   duplicates reaching this stage mean hostile/corrupted input, and the
 *   fatal classification stays explicit — never a silent last-wins);
 * - `excludes` edges pointing at unknown ids → fatal;
 * - exclusion cycles (including self-exclusion) → fatal, reported with the
 *   normalized cycle path;
 * - overlapping competing rules without an explicit exclusion → warning
 *   (`known-conflict`); precedence by position is never assumed;
 * - rules excluded by a strictly higher-priority rule whose match subsumes
 *   theirs → warning (`unreachable-rule`);
 * - every well-formed, acyclic `excludes` edge → audit-level
 *   `intentional-override` diagnostic (the explicit override declaration).
 *
 * Determinism: diagnostics are sorted by (ruleId, reason rank, targetId,
 * cycle path), so identical rule sets produce byte-identical reports
 * regardless of the order rules appear in the unit. Match-overlap and
 * match-subsumption are conservative *static* approximations over the
 * declarative data only (url hostnames/path prefixes, dom required
 * selectors) — the analyzer never evaluates a selector against a document.
 *
 * Module constraints:
 * - Pure and DOM-free; imports only from `src/rules/schema` pure modules
 *   and this directory's contracts. No host globals, no dynamic imports,
 *   no network, no handler/DOM instantiation, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: never throws; every result is deeply frozen plain data.
 */

import { createRuleDefinition } from "../schema/validate";
import type { RuleDefinition } from "../schema/contracts";
import { COMPILER_ABI_VERSION, ENGINE_ABI_VERSION } from "./contracts";
import {
	COMPILED_RULE_ENTRY_FIELDS,
	CONFLICT_REASON_ORDER,
	LINKED_RULE_ENTRY_FIELDS,
	UNIT_BASE_FIELDS,
} from "./conflict-contracts";
import type {
	ConflictDiagnostic,
	ConflictInputError,
	ConflictReason,
	ConflictReport,
	ConflictResult,
	ConflictSeverity,
} from "./conflict-contracts";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Result of validating the unit envelope: accepted rows or a frozen error. */
type ReadRowsResult =
	| { readonly ok: true; readonly rows: RuleRow[] }
	| { readonly ok: false; readonly error: ConflictInputError };

function inputError(
	reason: ConflictInputError["reason"],
	extra?: {
		field?: string;
		index?: number;
		id?: string;
	},
): { readonly ok: false; readonly error: ConflictInputError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(extra !== undefined && extra.field !== undefined
				? { field: extra.field }
				: {}),
			...(extra !== undefined && extra.index !== undefined
				? { index: extra.index }
				: {}),
			...(extra !== undefined && extra.id !== undefined
				? { id: extra.id }
				: {}),
		}),
	};
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** Deeply freeze plain data (objects/arrays); leaves primitives as-is. */
function deepFreeze(value: unknown): void {
	if (typeof value !== "object" || value === null) {
		return;
	}
	if (Object.isFrozen(value)) {
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			deepFreeze(item);
		}
		Object.freeze(value);
		return;
	}
	const record = value as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		deepFreeze(record[key]);
	}
	Object.freeze(record);
}

/** Effective scheduling priority (undeclared = 0). */
function priorityOf(rule: RuleDefinition): number {
	return rule.priority ?? 0;
}

/** True when the rule declares competing `content` selectors. */
function hasCompetingRole(rule: RuleDefinition): boolean {
	const content = rule.selectors?.content;
	return content !== undefined && content.length > 0;
}

// ---------------------------------------------------------------------------
// Static match-axis approximations (declarative data only)
// ---------------------------------------------------------------------------

/**
 * Conservative static hostname overlap: overlapping (or unconstrained by
 * either side) hostname sets mean some document could match both rules.
 */
function hostnamesOverlap(a: RuleDefinition, b: RuleDefinition): boolean {
	const ha = a.match.url?.hostnames;
	const hb = b.match.url?.hostnames;
	if (ha === undefined || hb === undefined) {
		return true; // unconstrained side
	}
	for (const host of ha) {
		if (hb.includes(host)) {
			return true;
		}
	}
	return false;
}

/**
 * Conservative static path overlap: two prefix sets overlap when one
 * member is a prefix of (or equal to) a member of the other.
 */
function pathsOverlap(a: RuleDefinition, b: RuleDefinition): boolean {
	const pa = a.match.url?.pathPrefixes;
	const pb = b.match.url?.pathPrefixes;
	if (pa === undefined || pb === undefined) {
		return true;
	}
	for (const p of pa) {
		for (const q of pb) {
			if (p.startsWith(q) || q.startsWith(p)) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Conservative static DOM overlap: two declared `requiredSelectors` sets
 * could both be satisfiable by one document (selector satisfiability is
 * undecidable DOM-free, so any pairing counts as possible overlap).
 */
function domOverlapPossible(a: RuleDefinition, b: RuleDefinition): boolean {
	const ra = a.match.dom?.requiredSelectors;
	const rb = b.match.dom?.requiredSelectors;
	if (ra === undefined || rb === undefined) {
		return true;
	}
	return ra.length > 0 && rb.length > 0;
}

/** Static overlap: some document could match both rules. */
function matchesOverlap(a: RuleDefinition, b: RuleDefinition): boolean {
	return (
		hostnamesOverlap(a, b) && pathsOverlap(a, b) && domOverlapPossible(a, b)
	);
}

/**
 * Conservative static subsumption (`a ⊇ b`): every document matching `b`
 * also matches `a`. Required-selectors equality is the only DOM-axis
 * subsumption a DOM-free analyzer may claim; anything more specific is
 * undecidable and conservatively reported as *not* subsuming.
 */
function matchSubsumes(a: RuleDefinition, b: RuleDefinition): boolean {
	const ha = a.match.url?.hostnames;
	const hb = b.match.url?.hostnames;
	if (ha !== undefined && hb !== undefined) {
		for (const host of hb) {
			if (!ha.includes(host)) {
				return false;
			}
		}
	} else if (ha !== undefined && hb === undefined) {
		// b is unconstrained by hostname, a is not: not subsumed.
		return false;
	}
	const pa = a.match.url?.pathPrefixes;
	const pb = b.match.url?.pathPrefixes;
	if (pa !== undefined) {
		if (pb === undefined) {
			return false;
		}
		for (const p of pb) {
			if (!pa.some((q) => p.startsWith(q))) {
				return false;
			}
		}
	}
	const ra = a.match.dom?.requiredSelectors;
	const rb = b.match.dom?.requiredSelectors;
	if (ra !== undefined && rb !== undefined) {
		if (
			ra.length !== rb.length ||
			ra.some((selector, i) => selector !== rb[i])
		) {
			return false;
		}
	} else if (ra !== undefined && rb === undefined) {
		return false;
	}
	return true;
}

// ---------------------------------------------------------------------------
// Input validation (from unknown — the analyzer trusts no types)
// ---------------------------------------------------------------------------

interface RuleRow {
	readonly rule: RuleDefinition;
	readonly index: number;
}

/**
 * Validate a compile unit (Story A `rules` or Story B `linkedRules` shape)
 * from `unknown`: closed field sets, ABI stamps, list shape, and per-rule
 * re-validation through the RFC-4301 constructor (rejecting unknown fields,
 * functions, and any other non-data values independently of caller types).
 */
function readRuleRows(input: unknown): ReadRowsResult {
	const record = asRecord(input);
	if (record === undefined) {
		return inputError("not-an-object");
	}

	const linked = record["linkedRules"] !== undefined;
	const allowed = new Set<string>(UNIT_BASE_FIELDS);
	if (linked) {
		allowed.delete("rules");
		allowed.add("registry");
		allowed.add("linkedRules");
	} else {
		allowed.delete("linkedRules");
	}
	for (const key of Object.keys(record)) {
		if (!allowed.has(key)) {
			return inputError("undeclared-field", { field: key });
		}
	}

	const abi = record["compilerAbi"];
	const engineAbi = record["engineAbi"];
	if (
		typeof abi !== "number" ||
		typeof engineAbi !== "number" ||
		!Number.isInteger(abi) ||
		!Number.isInteger(engineAbi) ||
		abi !== COMPILER_ABI_VERSION ||
		engineAbi !== ENGINE_ABI_VERSION
	) {
		return inputError("abi-mismatch", { field: "compilerAbi/engineAbi" });
	}

	const field = linked ? "linkedRules" : "rules";
	const rawRules: unknown = record[field];
	if (rawRules === undefined) {
		return inputError("missing-rules", { field });
	}
	if (!Array.isArray(rawRules)) {
		return inputError("not-a-list", { field });
	}

	const entryFields = linked
		? LINKED_RULE_ENTRY_FIELDS
		: COMPILED_RULE_ENTRY_FIELDS;
	const rows: RuleRow[] = [];
	for (let i = 0; i < rawRules.length; i++) {
		const entry = asRecord(rawRules[i]);
		if (entry === undefined) {
			return inputError("invalid-rule-entry", {
				field: `${field}[${i}]`,
				index: i,
			});
		}
		for (const key of Object.keys(entry)) {
			if (!entryFields.has(key)) {
				return inputError("invalid-rule-entry", {
					field: `${field}[${i}].${key}`,
					index: i,
				});
			}
		}
		if (typeof entry["hash"] !== "string") {
			return inputError("invalid-rule-entry", {
				field: `${field}[${i}].hash`,
				index: i,
			});
		}
		const ruleResult = createRuleDefinition(entry["rule"]);
		if (!ruleResult.ok) {
			return inputError("rule-rejected", {
				field: `${field}[${i}].rule`,
				index: i,
			});
		}
		rows.push({ rule: ruleResult.value, index: i });
	}
	return { ok: true, rows };
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

interface DiagnosticsAccumulator {
	readonly diagnostics: ConflictDiagnostic[];
}

function push(
	acc: DiagnosticsAccumulator,
	severity: ConflictSeverity,
	reason: ConflictReason,
	ruleId: string,
	extra?: { targetId?: string; cycle?: readonly string[] },
): void {
	acc.diagnostics.push(
		Object.freeze({
			severity,
			reason,
			ruleId,
			...(extra !== undefined && extra.targetId !== undefined
				? { targetId: extra.targetId }
				: {}),
			...(extra !== undefined && extra.cycle !== undefined
				? { cycle: Object.freeze([...extra.cycle]) }
				: {}),
		}),
	);
}

/**
 * Stable diagnostic order: primary rule id (code-unit order), then reason
 * rank (fixed `CONFLICT_REASON_ORDER`), then target id, then cycle path.
 */
function compareDiagnostics(
	a: ConflictDiagnostic,
	b: ConflictDiagnostic,
): number {
	if (a.ruleId !== b.ruleId) {
		return a.ruleId < b.ruleId ? -1 : 1;
	}
	const ra = CONFLICT_REASON_ORDER.indexOf(a.reason);
	const rb = CONFLICT_REASON_ORDER.indexOf(b.reason);
	if (ra !== rb) {
		return ra - rb;
	}
	const ta = a.targetId ?? "";
	const tb = b.targetId ?? "";
	if (ta !== tb) {
		return ta < tb ? -1 : 1;
	}
	const ca = a.cycle !== undefined ? a.cycle.join("\u0000") : "";
	const cb = b.cycle !== undefined ? b.cycle.join("\u0000") : "";
	return ca < cb ? -1 : ca > cb ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Graph analysis
// ---------------------------------------------------------------------------

/**
 * Exclusion-graph analysis: unknown targets (fatal), cycles (fatal,
 * normalized to start at the lexicographically smallest member), and — for
 * the well-formed acyclic edges — the intentional-override audit
 * diagnostics. Returns the set of edge keys that participate in a cycle so
 * later stages can skip them.
 */
function analyzeExclusionGraph(
	rows: readonly RuleRow[],
	idToRule: ReadonlyMap<string, RuleDefinition>,
	acc: DiagnosticsAccumulator,
): Set<string> {
	// Adjacency over unique ids only (duplicates are already fatal).
	const edges = new Map<string, string[]>();
	for (const row of rows) {
		const excludes = row.rule.excludes;
		if (excludes === undefined) {
			continue;
		}
		const targets: string[] = [];
		for (const target of excludes) {
			if (!idToRule.has(target)) {
				push(acc, "fatal", "unknown-exclude-target", row.rule.id, {
					targetId: target,
				});
				continue;
			}
			targets.push(target);
		}
		if (targets.length > 0) {
			const existing = edges.get(row.rule.id);
			if (existing === undefined) {
				edges.set(row.rule.id, targets);
			} else {
				for (const target of targets) {
					if (!existing.includes(target)) {
						existing.push(target);
					}
				}
			}
		}
	}

	// Cycle detection: iterative DFS with coloring; each gray back-edge
	// yields one normalized cycle. Cycle keys are deduplicated.
	const WHITE = 0;
	const GRAY = 1;
	const BLACK = 2;
	const color = new Map<string, number>();
	const parent = new Map<string, string>();
	const stack: { id: string; nextIndex: number }[] = [];
	const seenCycles = new Set<string>();
	const cyclicEdgeKeys = new Set<string>();
	const orderedIds = [...edges.keys()].sort();
	for (const root of orderedIds) {
		if (color.get(root) !== undefined) {
			continue;
		}
		color.set(root, GRAY);
		stack.push({ id: root, nextIndex: 0 });
		while (stack.length > 0) {
			const top = stack[stack.length - 1];
			if (top === undefined) {
				break;
			}
			const adjacency = edges.get(top.id) ?? [];
			if (top.nextIndex >= adjacency.length) {
				color.set(top.id, BLACK);
				stack.pop();
				continue;
			}
			const target = adjacency[top.nextIndex];
			top.nextIndex += 1;
			if (target === undefined) {
				continue;
			}
			const targetColor = color.get(target) ?? WHITE;
			if (targetColor === GRAY) {
				// Back-edge: reconstruct the cycle path target -> ... -> top.
				const path: string[] = [];
				let cursor: string | undefined = top.id;
				while (cursor !== undefined && cursor !== target) {
					path.unshift(cursor);
					cursor = parent.get(cursor);
				}
				path.unshift(target);
				const cycle = [...path, target];
				const rotated = rotateToSmallest(
					cycle.slice(0, cycle.length - 1),
				);
				const key = rotated.join("\u0000");
				if (!seenCycles.has(key)) {
					seenCycles.add(key);
					for (let i = 0; i < path.length; i++) {
						const source = path[i];
						const next = path[(i + 1) % path.length];
						if (source !== undefined && next !== undefined) {
							cyclicEdgeKeys.add(edgeKey(source, next));
						}
					}
					push(
						acc,
						"fatal",
						"exclusion-cycle",
						rotated[0] ?? target,
						{
							cycle: [...rotated, rotated[0] ?? target],
						},
					);
				}
			} else if (targetColor === WHITE) {
				parent.set(target, top.id);
				color.set(target, GRAY);
				stack.push({ id: target, nextIndex: 0 });
			}
		}
	}

	// Intentional overrides: every well-formed, non-cyclic edge.
	for (const source of orderedIds) {
		const adjacency = edges.get(source);
		if (adjacency === undefined) {
			continue;
		}
		for (const target of adjacency) {
			if (
				cyclicEdgeKeys.has(edgeKey(source, target)) ||
				cyclicEdgeKeys.has(edgeKey(target, source))
			) {
				continue;
			}
			push(acc, "intentional-override", "intentional-override", source, {
				targetId: target,
			});
		}
	}

	return cyclicEdgeKeys;
}

function edgeKey(source: string, target: string): string {
	return `${source}\u0000${target}`;
}

/** Rotate a cycle so its lexicographically smallest member comes first. */
function rotateToSmallest(cycle: readonly string[]): string[] {
	let smallest = 0;
	for (let i = 1; i < cycle.length; i++) {
		const current = cycle[i];
		const best = cycle[smallest];
		if (current !== undefined && best !== undefined && current < best) {
			smallest = i;
		}
	}
	return [...cycle.slice(smallest), ...cycle.slice(0, smallest)];
}

/**
 * Pairwise known conflicts: competing rules that can overlap and where
 * neither side excludes the other. Explicit exclusion (in either direction)
 * is the declared resolution and suppresses the warning.
 */
function analyzeKnownConflicts(
	rows: readonly RuleRow[],
	acc: DiagnosticsAccumulator,
): void {
	const competing = rows.filter((row) => hasCompetingRole(row.rule));
	for (let i = 0; i < competing.length; i++) {
		for (let j = i + 1; j < competing.length; j++) {
			const a = competing[i];
			const b = competing[j];
			if (a === undefined || b === undefined) {
				continue;
			}
			if (a.rule.id === b.rule.id) {
				continue; // duplicate ids are already fatal
			}
			if (
				excludesEither(a.rule, b.rule) ||
				!matchesOverlap(a.rule, b.rule)
			) {
				continue;
			}
			const [first, second] =
				a.rule.id < b.rule.id ? [a.rule, b.rule] : [b.rule, a.rule];
			push(acc, "warning", "known-conflict", first.id, {
				targetId: second.id,
			});
		}
	}
}

function excludesEither(a: RuleDefinition, b: RuleDefinition): boolean {
	const ea = a.excludes;
	const eb = b.excludes;
	return (
		(ea !== undefined && ea.includes(b.id)) ||
		(eb !== undefined && eb.includes(a.id))
	);
}

/**
 * Unreachable rules: a rule excluded by a strictly higher-priority rule
 * whose match subsumes it can never run.
 */
function analyzeUnreachable(
	rows: readonly RuleRow[],
	idToRow: ReadonlyMap<string, RuleRow>,
	acc: DiagnosticsAccumulator,
): void {
	for (const row of rows) {
		const excludes = row.rule.excludes;
		if (excludes === undefined) {
			continue;
		}
		for (const target of excludes) {
			const targetRow = idToRow.get(target);
			if (targetRow === undefined) {
				continue; // unknown target already fatal
			}
			if (
				priorityOf(row.rule) > priorityOf(targetRow.rule) &&
				matchSubsumes(row.rule, targetRow.rule)
			) {
				push(acc, "warning", "unreachable-rule", target, {
					targetId: row.rule.id,
				});
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Validate the conflict/override graph of a compiled rule set.
 *
 * `input` is a Story A {@link RuleCompileUnit} (`rules` list) or a Story B
 * {@link LinkedCompileUnit} (`linkedRules` list); it is structurally
 * re-validated from `unknown` — unknown envelope/entry fields, wrong ABI
 * stamps, non-list rule sets, non-string hashes, and rules that fail the
 * RFC-4301 constructor (functions, unknown fields, non-data values) are
 * rejected as frozen error data. Accepted inputs yield a deeply frozen
 * {@link ConflictReport} whose `ok` is true iff no fatal diagnostic exists.
 *
 * Never throws, never instantiates a handler or DOM node, never performs
 * dynamic imports or network access, and never assumes implicit
 * precedence: an override counts only when declared via `excludes`.
 */
export function validateRuleConflicts(input: unknown): ConflictResult {
	try {
		return validateRuleConflictsUnchecked(input);
	} catch {
		// Unreachable for data inputs; the analyzer boundary stays total.
		return inputError("not-an-object");
	}
}

function validateRuleConflictsUnchecked(input: unknown): ConflictResult {
	const read = readRuleRows(input);
	if (!read.ok) {
		return { ok: false, error: read.error };
	}
	const rows = read.rows;

	const acc: DiagnosticsAccumulator = { diagnostics: [] };

	// Duplicate ids: explicit fatal (upstream already rejects them; here it
	// can only mean hostile or corrupted input — never last-wins).
	const idToRow = new Map<string, RuleRow>();
	const idToRule = new Map<string, RuleDefinition>();
	for (const row of rows) {
		if (!idToRule.has(row.rule.id)) {
			idToRow.set(row.rule.id, row);
			idToRule.set(row.rule.id, row.rule);
		} else {
			push(acc, "fatal", "duplicate-rule-id", row.rule.id);
		}
	}

	const uniqueRows: RuleRow[] = [...idToRow.values()];

	analyzeExclusionGraph(uniqueRows, idToRule, acc);
	analyzeKnownConflicts(uniqueRows, acc);
	analyzeUnreachable(uniqueRows, idToRow, acc);

	const diagnostics = acc.diagnostics.slice().sort(compareDiagnostics);
	let fatalCount = 0;
	let warningCount = 0;
	let overrideCount = 0;
	for (const diagnostic of diagnostics) {
		if (diagnostic.severity === "fatal") {
			fatalCount += 1;
		} else if (diagnostic.severity === "warning") {
			warningCount += 1;
		} else {
			overrideCount += 1;
		}
	}

	const report: ConflictReport = {
		ok: fatalCount === 0,
		fatalCount,
		warningCount,
		overrideCount,
		diagnostics,
	};
	deepFreeze(report);
	return { ok: true, value: report };
}
