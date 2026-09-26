/**
 * RFC-6201 Story D-6 — final capability/degradation summary (pure data).
 *
 * Closes the Story D capability/degradation aggregation into one auditable
 * artifact: it joins the reviewed capability registry (RFC-5201 Story B
 * claim table) with the hard-fork full-manifest degradation evidence and
 * fails closed whenever the two sources drift. Nothing here is
 * hand-written: every count, format and strategy is recomputed from the
 * two inputs, so the summary can never mask drift in either source.
 *
 * Fail-closed: a manifest whose format list is not exactly the five-format
 * `CAPABILITY_FORMATS` closed set, an entry with an unknown format or
 * status, a malformed/unknown degradation code (`kind:strategy`), a
 * summary block that disagrees with the recomputed totals, a degradation
 * kind with no registered descriptor in that format, or a degradation
 * strategy that contradicts every registered descriptor of that kind in
 * that format aborts the summary with a stable issue code and produces no
 * partial summary.
 *
 * Module constraints (mirrors `types.ts`): DOM-free, filesystem-free,
 * host-global-free; runtime imports only from sibling modules inside
 * `exporters/capabilities`.
 */

import { CAPABILITY_FORMATS, isCapabilityFormat } from './formats';
import type { CapabilityFormat } from './formats';
import type { CapabilityRegistry } from './registry';
import type { ExporterCapabilityLevel } from '../contracts';

/** Stable issue codes for final-summary validation failures. */
export type FinalSummaryIssueCode =
	| 'invalid-formats'
	| 'invalid-entry'
	| 'invalid-degradation'
	| 'unknown-strategy'
	| 'missing-descriptor'
	| 'strategy-mismatch'
	| 'summary-mismatch';

/** One deterministic final-summary validation issue. */
export interface FinalSummaryIssue {
	readonly code: FinalSummaryIssueCode;
	readonly message: string;
}

/** Structural (post-parse) projection of one full-manifest entry. */
export interface FinalSummaryEntryInput {
	readonly format: string;
	readonly status: 'success' | 'lossy';
	readonly degradations: readonly string[];
}

/** Structural (post-parse) projection of the full-manifest summary block. */
export interface FinalSummarySummaryInput {
	readonly fixtureCount: number;
	readonly entryCount: number;
	readonly statusCounts: Readonly<Record<'success' | 'lossy', number>>;
	readonly degradationCounts: Readonly<Record<string, number>>;
}

/** Structural (post-parse) projection of the hard-fork full manifest. */
export interface FinalSummaryManifestInput {
	readonly formats: readonly string[];
	readonly entries: readonly FinalSummaryEntryInput[];
	readonly summary: FinalSummarySummaryInput;
}

/** Per-format capability claim distribution, derived from the registry. */
export interface FinalSummaryFormatMatrixRow {
	readonly format: CapabilityFormat;
	readonly exact: number;
	readonly approximate: number;
	readonly unsupported: number;
	readonly total: number;
}

/** One degradation code (`kind:strategy`) with per-format occurrence counts. */
export interface FinalSummaryDegradationRow {
	readonly kind: string;
	readonly strategy: string;
	/** Fixed `CAPABILITY_FORMATS` order; 0 when a format never triggers it. */
	readonly formatCounts: readonly { readonly format: CapabilityFormat; readonly count: number }[];
	/** Total occurrences across all formats. */
	readonly total: number;
}

/** The single auditable capability/degradation summary (deeply frozen). */
export interface CapabilityDegradationFinalSummary {
	/** The five-format closed set, in fixed order. */
	readonly formats: readonly CapabilityFormat[];
	readonly fixtureCount: number;
	readonly entryCount: number;
	readonly statusCounts: Readonly<Record<'success' | 'lossy', number>>;
	/** Capability claim distribution per format, registry-derived. */
	readonly formatMatrix: readonly FinalSummaryFormatMatrixRow[];
	/** Degradation evidence, sorted by (kind, strategy). */
	readonly degradationRows: readonly FinalSummaryDegradationRow[];
	/** Sum of all degradation occurrences. */
	readonly degradationTotal: number;
}

/** Result: either the frozen summary or the full deterministic issue list. */
export type FinalSummaryResult =
	| { readonly ok: true; readonly summary: CapabilityDegradationFinalSummary }
	| { readonly ok: false; readonly issues: readonly FinalSummaryIssue[] };

/** Registry claim distribution for one format, fixed member order. */
function registryFormatMatrixRow(
	registry: CapabilityRegistry,
	format: CapabilityFormat,
): FinalSummaryFormatMatrixRow {
	const counts: Record<ExporterCapabilityLevel, number> = { exact: 0, approximate: 0, unsupported: 0 };
	for (const descriptor of registry.getCapabilitiesByFormat(format)) {
		counts[descriptor.level] += 1;
	}
	return Object.freeze({
		format,
		exact: counts.exact,
		approximate: counts.approximate,
		unsupported: counts.unsupported,
		total: counts.exact + counts.approximate + counts.unsupported,
	});
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

/**
 * Derive the final capability/degradation summary. Pure function of the
 * registry and the parsed full-manifest projection: same inputs in, same
 * frozen summary out; any drift between them yields `ok: false`.
 */
export function buildCapabilityDegradationFinalSummary(
	registry: CapabilityRegistry,
	manifest: FinalSummaryManifestInput,
): FinalSummaryResult {
	const issues: FinalSummaryIssue[] = [];

	// 1. The manifest must cover exactly the five-format capability closed set.
	if (
		!Array.isArray(manifest.formats) ||
		manifest.formats.length !== CAPABILITY_FORMATS.length ||
		manifest.formats.some((format, index) => format !== CAPABILITY_FORMATS[index])
	) {
		issues.push({
			code: 'invalid-formats',
			message: 'manifest formats must be exactly the five-format capability closed set in order',
		});
	}

	// 2. Validate entries and collect per (kind, strategy, format) evidence.
	const observed = new Map<string, Map<CapabilityFormat, number>>();
	const statusCounts = { success: 0, lossy: 0 };
	if (!Array.isArray(manifest.entries)) {
		issues.push({ code: 'invalid-entry', message: 'manifest entries must be an array' });
	} else {
		for (const entry of manifest.entries) {
			const entryFormat: unknown = entry?.format;
			const entryStatus: unknown = entry?.status;
			const entryDegradations: unknown = entry?.degradations;
			if (
				entry === null ||
				typeof entry !== 'object' ||
				!isCapabilityFormat(entryFormat) ||
				(entryStatus !== 'success' && entryStatus !== 'lossy')
			) {
				issues.push({
					code: 'invalid-entry',
					message: `invalid manifest entry for format '${String(entryFormat)}'`,
				});
				continue;
			}
			statusCounts[entryStatus] += 1;
			if (!Array.isArray(entryDegradations)) {
				issues.push({
					code: 'invalid-degradation',
					message: `manifest entry degradations must be an array (format '${entryFormat}')`,
				});
				continue;
			}
			for (const code of entryDegradations) {
				const separator = typeof code === 'string' ? code.indexOf(':') : -1;
				if (separator <= 0 || separator === code.length - 1) {
					issues.push({
						code: 'invalid-degradation',
						message: `malformed degradation code '${String(code)}' (expected 'kind:strategy')`,
					});
					continue;
				}
				const kind = code.slice(0, separator);
				const strategy = code.slice(separator + 1);
				if (strategy !== 'plain-text' && strategy !== 'html-passthrough' && strategy !== 'omit') {
					issues.push({
						code: 'unknown-strategy',
						message: `degradation '${code}' uses an unknown fallback strategy`,
					});
					continue;
				}
				// 3. Cross-check against the reviewed registry claims.
				const matching = registry
					.getCapabilitiesByFormat(entryFormat)
					.filter((descriptor) => descriptor.behaviorId.split('.')[1] === kind);
				if (matching.length === 0) {
					issues.push({
						code: 'missing-descriptor',
						message: `degradation kind '${kind}' has no registered descriptor in format '${entryFormat}'`,
					});
					continue;
				}
				if (!matching.some((descriptor) => descriptor.fallback.strategy === strategy)) {
					issues.push({
						code: 'strategy-mismatch',
						message: `degradation '${code}' contradicts every registered '${entryFormat}' descriptor of kind '${kind}'`,
					});
					continue;
				}
				const byFormat = observed.get(code) ?? new Map<CapabilityFormat, number>();
				byFormat.set(entryFormat, (byFormat.get(entryFormat) ?? 0) + 1);
				observed.set(code, byFormat);
			}
		}
	}

	// 4. The summary block must agree with the recomputed totals.
	const summary = manifest.summary;
	const entryCount = Array.isArray(manifest.entries) ? manifest.entries.length : -1;
	const recomputedDegradationCounts: Record<string, number> = {};
	for (const [code, byFormat] of observed) {
		recomputedDegradationCounts[code] = [...byFormat.values()].reduce((a, b) => a + b, 0);
	}
	if (
		summary === null ||
		typeof summary !== 'object' ||
		typeof summary.fixtureCount !== 'number' ||
		typeof summary.entryCount !== 'number' ||
		summary.entryCount !== entryCount ||
		summary.statusCounts?.success !== statusCounts.success ||
		summary.statusCounts?.lossy !== statusCounts.lossy
	) {
		issues.push({ code: 'summary-mismatch', message: 'summary block disagrees with recomputed manifest totals' });
	}
	const manifestDegradationCounts = summary?.degradationCounts;
	const observedCodes = Object.keys(recomputedDegradationCounts);
	if (
		manifestDegradationCounts === null ||
		typeof manifestDegradationCounts !== 'object' ||
		Object.keys(manifestDegradationCounts).length !== observedCodes.length ||
		observedCodes.some(
			(code) => manifestDegradationCounts[code] !== recomputedDegradationCounts[code],
		)
	) {
		issues.push({ code: 'summary-mismatch', message: 'degradationCounts disagrees with recomputed evidence' });
	}

	if (issues.length > 0) {
		return { ok: false, issues: Object.freeze(issues) };
	}

	// 5. Assemble the deterministic, deeply frozen summary.
	const formats = Object.freeze([...CAPABILITY_FORMATS]);
	const formatMatrix = Object.freeze(
		CAPABILITY_FORMATS.map((format) => registryFormatMatrixRow(registry, format)),
	);
	const degradationRows: FinalSummaryDegradationRow[] = [];
	let degradationTotal = 0;
	for (const [code, byFormat] of [...observed.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
		const separator = code.indexOf(':');
		const formatCounts = Object.freeze(
			CAPABILITY_FORMATS.map((format) =>
				Object.freeze({ format, count: byFormat.get(format) ?? 0 }),
			),
		);
		const total = formatCounts.reduce((sum, row) => sum + row.count, 0);
		degradationTotal += total;
		degradationRows.push(
			Object.freeze({
				kind: code.slice(0, separator),
				strategy: code.slice(separator + 1),
				formatCounts,
				total,
			}),
		);
	}

	const finalSummary: CapabilityDegradationFinalSummary = {
		formats,
		fixtureCount: summary.fixtureCount,
		entryCount,
		statusCounts: Object.freeze({ ...statusCounts }),
		formatMatrix,
		degradationRows: Object.freeze(degradationRows),
		degradationTotal,
	};
	return { ok: true, summary: Object.freeze(finalSummary) };
}
