/**
 * RFC-3203 Story C — resource limits and malicious-input gating for the
 * Profile canonicalization path.
 *
 * The canonicalizer and the defined fallback consume untrusted
 * {@link CanonicalDomNode} pseudo-objects (plain records an adapter — or a
 * hostile caller — produced). Structural trusts like "the tree is finite"
 * or "text is bounded" cannot be assumed: deep trees, wide trees, cyclic
 * child snapshots, giant strings and diagnostic floods must all be gated
 * *before* recursion or allocation, mirroring the RFC-3103 validator limit
 * pattern but self-protecting instead of only reporting.
 *
 * Design:
 * - One frozen, documented default limit set ({@link
 *   DEFAULT_CANONICAL_LIMITS}); callers may override individual limits with
 *   positive integers (tests use low limits to exercise boundaries).
 * - One {@link CanonicalResourceBudget} per canonicalization run. It counts
 *   visited nodes and accumulated text and, once a hard gate trips, marks
 *   the run exhausted so every walker returns immediately — no stack
 *   overflow, no unbounded loop, no unbounded allocation.
 * - Diagnostic volume is bounded separately: issue count and per-message
 *   length caps keep the issue channel readable and frozen.
 *
 * Module constraints: DOM-free (only the port shape from `dom-adapter`), no
 * host globals, no concrete DOM implementation imports.
 */

import type { CanonicalDomNode } from './dom-adapter';

/**
 * Stable machine-readable codes emitted when a canonicalization resource
 * gate trips. Part of the public contract.
 */
export type CanonicalResourceExceededCode =
	/** The content tree exceeded the configured maximum depth. */
	| 'resource-depth-exceeded'
	/** The run exceeded the configured maximum visited node count. */
	| 'resource-node-count-exceeded'
	/** The run exceeded the configured cumulative text volume. */
	| 'resource-text-volume-exceeded';

/**
 * Optional per-run resource limits. Every field is optional; invalid values
 * (non-numbers, non-integers, values < 1) fall back to the documented
 * default instead of throwing, and every valid value is clamped to the
 * absolute hard ceilings (`ABSOLUTE_CANONICAL_LIMIT_CEILINGS`), so a
 * hostile caller cannot weaponize the limits channel itself.
 */
export interface CanonicalResourceLimits {
	/** Max content-tree depth (host root children are depth 1). */
	readonly maxDepth?: number;
	/** Max total adapted nodes visited by one canonicalization run. */
	readonly maxNodes?: number;
	/** Max cumulative text characters accepted into the Profile. */
	readonly maxTextLength?: number;
	/** Max canonicalization/fallback issues retained per run. */
	readonly maxIssues?: number;
	/** Max characters of any single issue message (or tag name). */
	readonly maxIssueMessageLength?: number;
}

/** Fully resolved, immutable limit set. */
export type ResolvedCanonicalLimits = Readonly<Required<CanonicalResourceLimits>>;

/**
 * Default resource limits (auditable, deliberately generous for legal
 * documents, deliberately far below anything that could exhaust a process):
 * - depth 256 mirrors the RFC-3103 validator's historical depth guard;
 * - 100 000 nodes is a fuzz/DoS bound orders of magnitude above real articles;
 * - 1 000 000 cumulative text characters bounds total memory from content;
 * - 500 issues / 500 characters per message keep diagnostics readable.
 */
export const DEFAULT_CANONICAL_LIMITS: ResolvedCanonicalLimits = Object.freeze({
	maxDepth: 256,
	maxNodes: 100_000,
	maxTextLength: 1_000_000,
	maxIssues: 500,
	maxIssueMessageLength: 500
});

/**
 * Absolute hard ceilings for caller-supplied overrides. Any override is
 * clamped to these before use, so a legal-but-huge value (e.g.
 * `maxDepth: 1e9`) cannot re-open the stack-overflow / memory / diagnostic
 * DoS surface the limits exist to close. Low-limit test overrides are
 * unaffected (clamping only lowers values above the ceiling).
 */
export const ABSOLUTE_CANONICAL_LIMIT_CEILINGS: Readonly<ResolvedCanonicalLimits> =
	Object.freeze({
		maxDepth: 512,
		maxNodes: 1_000_000,
		maxTextLength: 10_000_000,
		maxIssues: 10_000,
		maxIssueMessageLength: 10_000
	});

/** Positive-integer filter (mirrors the validator's limit normalization). */
function positiveInteger(value: number | undefined): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= 1
		? value
		: undefined;
}

/** Clamp one override: valid positive integers are capped at the absolute
 * ceiling; invalid values fall back to the default. */
function clampedOverride(
	value: number | undefined,
	defaultValue: number,
	ceiling: number
): number {
	const parsed = positiveInteger(value);
	if (parsed === undefined) return defaultValue;
	return Math.min(parsed, ceiling);
}

/** Resolve caller-supplied limit overrides against the defaults, clamped
 * to the absolute hard ceilings. */
export function resolveCanonicalLimits(
	partial: CanonicalResourceLimits | undefined
): ResolvedCanonicalLimits {
	return Object.freeze({
		maxDepth: clampedOverride(
			partial?.maxDepth,
			DEFAULT_CANONICAL_LIMITS.maxDepth,
			ABSOLUTE_CANONICAL_LIMIT_CEILINGS.maxDepth
		),
		maxNodes: clampedOverride(
			partial?.maxNodes,
			DEFAULT_CANONICAL_LIMITS.maxNodes,
			ABSOLUTE_CANONICAL_LIMIT_CEILINGS.maxNodes
		),
		maxTextLength: clampedOverride(
			partial?.maxTextLength,
			DEFAULT_CANONICAL_LIMITS.maxTextLength,
			ABSOLUTE_CANONICAL_LIMIT_CEILINGS.maxTextLength
		),
		maxIssues: clampedOverride(
			partial?.maxIssues,
			DEFAULT_CANONICAL_LIMITS.maxIssues,
			ABSOLUTE_CANONICAL_LIMIT_CEILINGS.maxIssues
		),
		maxIssueMessageLength: clampedOverride(
			partial?.maxIssueMessageLength,
			DEFAULT_CANONICAL_LIMITS.maxIssueMessageLength,
			ABSOLUTE_CANONICAL_LIMIT_CEILINGS.maxIssueMessageLength
		)
	});
}

/** Ellipsis marker appended when a message is clipped. */
const TRUNCATION_MARKER = '…[truncated]';

/** Clip one message to `maxLength` characters with a visible marker. */
export function clipForMessage(message: string, maxLength: number): string {
	if (message.length <= maxLength) return message;
	const keep = Math.max(0, maxLength - TRUNCATION_MARKER.length);
	return `${message.slice(0, keep)}${TRUNCATION_MARKER}`;
}

/**
 * Mutable per-run resource budget. The canonicalizer consults it before
 * every recursion, allocation and text acceptance; once a hard gate
 * (`depth` is checked by the walker, node/text here) trips, `exhausted`
 * stays true for the rest of the run and all walkers must return
 * immediately.
 */
export class CanonicalResourceBudget {
	readonly limits: ResolvedCanonicalLimits;
	private nodesVisited = 0;
	private textChars = 0;
	private readonly exceededCodes: CanonicalResourceExceededCode[] = [];

	constructor(limits: ResolvedCanonicalLimits) {
		this.limits = limits;
	}

	/** True once any hard gate tripped; walkers must stop immediately. */
	get exhausted(): boolean {
		return this.exceededCodes.length > 0;
	}

	/** Which gates tripped, in first-trip order (deterministic). */
	exceeded(): readonly CanonicalResourceExceededCode[] {
		return Object.freeze([...this.exceededCodes]);
	}

	/** Record one tripped gate (idempotent per code). */
	trip(code: CanonicalResourceExceededCode): void {
		if (!this.exceededCodes.includes(code)) {
			this.exceededCodes.push(code);
		}
	}

	/**
	 * Consume one node visit. Returns false (and trips
	 * `resource-node-count-exceeded`) when the node-count gate would be
	 * exceeded; the caller must stop traversing.
	 */
	tryConsumeNode(): boolean {
		if (this.exhausted) return false;
		if (this.nodesVisited >= this.limits.maxNodes) {
			this.trip('resource-node-count-exceeded');
			return false;
		}
		this.nodesVisited += 1;
		return true;
	}

	/**
	 * Accept up to `length` text characters. Returns how many characters
	 * (0..length) fit in the remaining budget; a value below `length` trips
	 * `resource-text-volume-exceeded`.
	 */
	allowText(length: number): number {
		if (this.exhausted || length <= 0) return 0;
		const remaining = this.limits.maxTextLength - this.textChars;
		if (length <= remaining) {
			this.textChars += length;
			return length;
		}
		this.textChars = this.limits.maxTextLength;
		this.trip('resource-text-volume-exceeded');
		return Math.max(0, remaining);
	}

	/** Remaining node budget (for bounded subtree scans). */
	remainingNodes(): number {
		return Math.max(0, this.limits.maxNodes - this.nodesVisited);
	}

	/** Remaining text budget in characters (for bounded subtree scans). */
	remainingText(): number {
		return Math.max(0, this.limits.maxTextLength - this.textChars);
	}

	/**
	 * Charge text that a bounded subtree scan already verified fits the
	 * remaining budget, even after another gate tripped mid-scan. Never
	 * exceeds `maxTextLength`.
	 */
	chargeText(length: number): void {
		this.textChars = Math.min(this.limits.maxTextLength, this.textChars + length);
	}
}

/** Caps for bounded subtree scans. */
export interface SubtreeScanCaps {
	readonly maxChars: number;
	readonly maxNodes: number;
	readonly maxDepth: number;
	/**
	 * Optional shared node-budget hook, consulted once per visited node.
	 * Returning false stops the scan (truncation reason `nodes`) so scans
	 * count against the same `maxNodes` budget as the walker itself and
	 * cannot multiply the total work.
	 */
	readonly onVisitNode?: () => boolean;
}

/** Why a bounded subtree scan stopped early. */
export type BoundedScanTruncationReason = 'chars' | 'nodes' | 'depth';

/** Result of a bounded subtree scan. */
export interface BoundedScanResult {
	readonly text: string;
	/** True when a cap stopped the scan before the subtree was exhausted. */
	readonly truncated: boolean;
	/** Present when `truncated`: which cap stopped the scan. */
	readonly reason?: BoundedScanTruncationReason;
}

/**
 * Iteratively collect the verbatim text of a subtree with hard caps. Cycle
 * safe: every visit counts against the node caps (`maxNodes` and, when
 * provided, the shared `onVisitNode` budget), every descent against
 * `maxDepth`, so cyclic pseudo-objects terminate. Never recurses, so no
 * stack overflow regardless of tree shape.
 */
export function collectBoundedRawText(
	node: CanonicalDomNode,
	caps: SubtreeScanCaps
): BoundedScanResult {
	const stack: { node: CanonicalDomNode; depth: number }[] = [{ node, depth: 0 }];
	let visited = 0;
	let text = '';
	let truncated = false;
	let reason: BoundedScanTruncationReason | undefined;
	while (stack.length > 0) {
		const entry = stack.pop();
		if (entry === undefined) break;
		if (entry.depth > caps.maxDepth) {
			truncated = true;
			reason = 'depth';
			break;
		}
		if (visited >= caps.maxNodes) {
			truncated = true;
			reason = 'nodes';
			break;
		}
		if (caps.onVisitNode !== undefined && !caps.onVisitNode()) {
			truncated = true;
			reason = 'nodes';
			break;
		}
		visited += 1;
		const current = entry.node;
		if (current.kind === 'text' || current.kind === 'cdata-section') {
			const value = current.text ?? '';
			if (text.length + value.length > caps.maxChars) {
				text += value.slice(0, Math.max(0, caps.maxChars - text.length));
				truncated = true;
				reason = 'chars';
				break;
			}
			text += value;
			continue;
		}
		const children = current.childNodes;
		for (let index = children.length - 1; index >= 0; index -= 1) {
			const child = children[index];
			if (child !== undefined) {
				stack.push({ node: child, depth: entry.depth + 1 });
			}
		}
	}
	return truncated ? { text, truncated: true, reason } : { text, truncated: false };
}
