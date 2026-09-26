/**
 * RFC-6201 Story D-6 — final capability/degradation summary contract.
 *
 * Locks the single auditable evidence that closes Story D's
 * capability/degradation aggregation: the summary must be fully derived
 * from the built-in capability registry (RFC-5201 Story B) and the
 * hard-fork full-manifest golden (RFC-6201 Story D), must be
 * deterministic, and must fail closed whenever either source drifts.
 *
 * The golden manifest itself is never modified here: drift is simulated on
 * deep structural copies, and the untouched baseline must always validate.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builtinCapabilityRegistry } from '../../src/exporter-capabilities';
import { buildCapabilityDegradationFinalSummary } from '../../src/exporters/capabilities/final-summary';
import type { FinalSummaryManifestInput } from '../../src/exporters/capabilities/final-summary';
import { CAPABILITY_FORMATS } from '../../src/exporters/capabilities/formats';

const __dirname = dirname(fileURLToPath(import.meta.url));
const manifestPath = join(__dirname, '..', 'golden', 'hard-fork', 'full-manifest.json');

interface RawManifest {
	manifestVersion: number;
	fixtureCount: number;
	fixtures: string[];
	formats: string[];
	failedFixtures: unknown[];
	summary: {
		fixtureCount: number;
		formatCount: number;
		entryCount: number;
		statusCounts: Record<'success' | 'lossy', number>;
		degradationCounts: Record<string, number>;
	};
	entries: {
		fixture: string;
		format: string;
		status: 'success' | 'lossy';
		mediaType: string;
		sha256: string;
		degradations: string[];
	}[];
}

function loadBaseline(): { raw: RawManifest; input: FinalSummaryManifestInput } {
	const raw: RawManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
	return {
		raw,
		input: {
			formats: raw.formats,
			entries: raw.entries.map(({ format, status, degradations }) => ({
				format,
				status,
				degradations,
			})),
			summary: {
				fixtureCount: raw.summary.fixtureCount,
				entryCount: raw.summary.entryCount,
				statusCounts: {
					success: raw.summary.statusCounts.success,
					lossy: raw.summary.statusCounts.lossy,
				},
				degradationCounts: { ...raw.summary.degradationCounts },
			},
		},
	};
}

/** Mutable structural mirror of {@link FinalSummaryManifestInput} for drift simulations. */
interface MutableEntry {
	format: string;
	status: 'success' | 'lossy';
	degradations: string[];
}
interface MutableSummary {
	fixtureCount: number;
	entryCount: number;
	statusCounts: { success: number; lossy: number };
	degradationCounts: Record<string, number>;
}
interface MutableManifest {
	formats: string[];
	entries: MutableEntry[];
	summary: MutableSummary;
}

/** Deep structural copy for drift simulations (golden file untouched). */
function copy(input: FinalSummaryManifestInput): MutableManifest {
	return JSON.parse(JSON.stringify(input));
}

describe('RFC-6201 D-6 final capability/degradation summary', () => {
	it('derives a valid summary from the untouched golden baseline', () => {
		const { raw, input } = loadBaseline();
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, input);
		expect(result.ok, JSON.stringify(result.ok ? null : result.issues)).toBe(true);
		if (!result.ok) return;
		const summary = result.summary;

		// The five-format closed set, fixed order, frozen.
		expect([...summary.formats]).toEqual([...CAPABILITY_FORMATS]);
		expect([...summary.formats]).toEqual(['commonmark', 'gfm', 'obsidian', 'html', 'plain']);
		expect(Object.isFrozen(summary.formats)).toBe(true);
		expect(Object.isFrozen(summary)).toBe(true);

		// Manifest totals are echoed, never re-authored.
		expect(summary.fixtureCount).toBe(raw.fixtureCount);
		expect(summary.fixtureCount).toBe(209);
		expect(summary.entryCount).toBe(raw.summary.entryCount);
		expect(summary.entryCount).toBe(1045);
		expect(summary.statusCounts.success).toBe(raw.summary.statusCounts.success);
		expect(summary.statusCounts.lossy).toBe(raw.summary.statusCounts.lossy);

		// Registry-derived per-format claim matrix covers all five formats.
		expect(summary.formatMatrix.map((row) => row.format)).toEqual([...CAPABILITY_FORMATS]);
		for (const row of summary.formatMatrix) {
			expect(row.total).toBe(row.exact + row.approximate + row.unsupported);
			expect(row.total).toBeGreaterThan(0);
		}

		// Every degradation code in the manifest summary block appears as a row
		// with a matching total; the grand total equals the sum of the block.
		const expectedCodes = Object.keys(raw.summary.degradationCounts).sort();
		expect(summary.degradationRows.map((row) => `${row.kind}:${row.strategy}`)).toEqual(expectedCodes);
		const grandTotal = Object.values(raw.summary.degradationCounts).reduce((a, b) => a + b, 0);
		expect(summary.degradationTotal).toBe(grandTotal);
		for (const row of summary.degradationRows) {
			const code = `${row.kind}:${row.strategy}`;
			expect(row.total).toBe(raw.summary.degradationCounts[code]);
			expect(row.formatCounts.map((c) => c.format)).toEqual([...CAPABILITY_FORMATS]);
			expect(row.total).toBe(row.formatCounts.reduce((sum, c) => sum + c.count, 0));
			// at least one format actually observed the degradation
			expect(row.formatCounts.some((c) => c.count > 0)).toBe(true);
		}
	});

	it('is deterministic: same inputs produce deeply equal frozen summaries', () => {
		const { input } = loadBaseline();
		const first = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, input);
		const second = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, copy(input));
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		expect(second).toEqual(first);
	});

	it('fails closed when the manifest format set drifts from the closed set', () => {
		const { input } = loadBaseline();
		const drifted = copy(input);
		drifted.formats = [...drifted.formats.slice(0, 4), 'markdown'];
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, drifted);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((issue) => issue.code === 'invalid-formats')).toBe(true);
	});

	it('fails closed when the summary block disagrees with the entries', () => {
		const { input } = loadBaseline();
		const drifted = copy(input);
		drifted.summary.statusCounts.success += 1;
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, drifted);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((issue) => issue.code === 'summary-mismatch')).toBe(true);
	});

	it('fails closed when degradationCounts is hand-edited', () => {
		const { input } = loadBaseline();
		const drifted = copy(input);
		const firstCode = Object.keys(drifted.summary.degradationCounts)[0]!;
		drifted.summary.degradationCounts[firstCode] =
			(drifted.summary.degradationCounts[firstCode] ?? 0) + 1;
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, drifted);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((issue) => issue.code === 'summary-mismatch')).toBe(true);
	});

	it('fails closed on an entry degradation for an unregistered kind', () => {
		const { input } = loadBaseline();
		const drifted = copy(input);
		const entry = drifted.entries.find((candidate) => candidate.degradations.length > 0)!;
		entry.degradations = ['noSuchKind:plain-text'];
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, drifted);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((issue) => issue.code === 'missing-descriptor')).toBe(true);
	});

	it('fails closed when a degradation strategy contradicts the registered claims', () => {
		const { input } = loadBaseline();
		const drifted = copy(input);
		const entry = drifted.entries.find((candidate) => candidate.degradations.length > 0)!;
		// e.g. plain-text fallback observed in a format that only registered
		// html-passthrough for that kind — mutate the strategy of a real code.
		const code = entry.degradations[0]!;
		const kind = code.slice(0, code.indexOf(':'));
		entry.degradations = [`${kind}:omit`];
		const result = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, drifted);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((issue) => issue.code === 'strategy-mismatch')).toBe(true);
	});

	it('fails closed on malformed degradation codes and unknown strategies', () => {
		const { input } = loadBaseline();
		const malformed = copy(input);
		const entry = malformed.entries.find((candidate) => candidate.degradations.length > 0)!;
		entry.degradations = ['not-a-code'];
		const malformedResult = buildCapabilityDegradationFinalSummary(builtinCapabilityRegistry, malformed);
		expect(malformedResult.ok).toBe(false);
		if (malformedResult.ok) return;
		expect(
			malformedResult.issues.some((issue) => issue.code === 'invalid-degradation'),
		).toBe(true);

		const unknownStrategy = copy(input);
		const other = unknownStrategy.entries.find((candidate) => candidate.degradations.length > 0)!;
		other.degradations = ['mathBlock:teleport'];
		const strategyResult = buildCapabilityDegradationFinalSummary(
			builtinCapabilityRegistry,
			unknownStrategy,
		);
		expect(strategyResult.ok).toBe(false);
		if (strategyResult.ok) return;
		expect(strategyResult.issues.some((issue) => issue.code === 'unknown-strategy')).toBe(true);
	});
});
