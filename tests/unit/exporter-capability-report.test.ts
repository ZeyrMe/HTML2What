import { describe, expect, test } from 'vitest';
import { initialBehaviorRegistry } from '../../src/profile/behaviors/registry';
import {
	builtinCapabilityRegistry,
	generateCapabilityMatrixReport,
	summarizeExportLoss,
	type CapabilityDescriptor,
} from '../../src/exporter-capabilities';
import { createCapabilityRegistry } from '../../src/exporters/capabilities/registry';

describe('RFC-5201 Story C capability reports', () => {
	test('generates a stable document directly from all six matrix formats', () => {
		const first = generateCapabilityMatrixReport(builtinCapabilityRegistry);
		const second = generateCapabilityMatrixReport(builtinCapabilityRegistry);

		expect(first).toBe(second);
		expect(first.endsWith('\n')).toBe(true);
		expect(first.endsWith('\n\n')).toBe(false);
		for (const format of ['markdown', 'commonmark', 'gfm', 'obsidian', 'html', 'plain']) {
			expect(first).toContain(`## ${format}\n`);
		}
		expect((first.match(/^- `behavior\./gm) ?? []).length).toBe(144);
		expect(first).toContain('exact: 21 · approximate: 3 · unsupported: 0 · total: 24');
		expect(first).toContain('exact: 15 · approximate: 4 · unsupported: 5 · total: 24');
		expect(first).not.toMatch(/\/(?:Users|Volumes|tmp)\//);
		expect(first).not.toMatch(/\b20\d\d-\d\d-\d\d[T ]/);
	});

	test('renders a custom registry from descriptor data rather than a hand-written matrix', () => {
		const firstBehavior = initialBehaviorRegistry.listBehaviors()[0];
		if (firstBehavior === undefined) throw new Error('expected an initial behavior');
		const descriptor: CapabilityDescriptor = {
			format: 'plain',
			behaviorId: firstBehavior.id,
			level: 'unsupported',
			granularity: 'behavior',
			fallback: { strategy: 'omit', summary: 'Omit this synthetic claim.' },
			lossDetails: ['Synthetic loss from the injected descriptor.'],
			fixtureRefs: [...firstBehavior.fixtureRefs],
		};
		const result = createCapabilityRegistry([descriptor], { knownBehaviorIds: [descriptor.behaviorId] });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const report = generateCapabilityMatrixReport(result.registry);
		expect(report).toContain('Omit this synthetic claim.');
		expect(report).toContain('Synthetic loss from the injected descriptor.');
		expect(report).toContain(`\`${descriptor.behaviorId}\` — unsupported`);
	});

	test('summarizes only actual degraded entries and enriches them from the registry', () => {
		const result = summarizeExportLoss({
			registry: builtinCapabilityRegistry,
			format: 'markdown',
			capabilityEntries: [
				{ kind: 'callout', level: 'exact', count: 1 },
				{ kind: 'figure', level: 'approximate', count: 2 },
			],
			degradations: [{ kind: 'figure', strategy: 'plain-text', count: 2 }],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.summary.items).toEqual([
			{
				kind: 'figure',
				behaviorId: 'behavior.figure.default',
				level: 'approximate',
				fallbackStrategy: 'plain-text',
				lossDetails: ['Figure grouping and the caption/media association are lost.'],
				count: 2,
			},
		]);
		expect(Object.isFrozen(result.summary)).toBe(true);
		expect(Object.isFrozen(result.summary.items)).toBe(true);
		expect(Object.isFrozen(result.summary.items[0]?.lossDetails)).toBe(true);
	});

	test('returns an empty loss list when every capability is exact', () => {
		const result = summarizeExportLoss({
			registry: builtinCapabilityRegistry,
			format: 'markdown',
			capabilityEntries: [{ kind: 'callout', level: 'exact', count: 2 }],
		});
		expect(result).toEqual({ ok: true, summary: { items: [] } });
	});

	test.each([
		['unknown format', { format: 'pdf' as never, capabilityEntries: [] }, 'unknown-format'],
		['unknown kind', { format: 'markdown', capabilityEntries: [{ kind: 'not-a-kind' as never, level: 'exact', count: 1 }] }, 'unknown-kind'],
		['negative count', { format: 'markdown', capabilityEntries: [{ kind: 'figure', level: 'approximate', count: -1 }] }, 'invalid-count'],
		['missing capability entries', { format: 'markdown', capabilityEntries: undefined as never }, 'invalid-capability-entries'],
		['invalid degradations input', { format: 'markdown', capabilityEntries: [], degradations: 'bad' as never }, 'invalid-degradations'],
		['level mismatch', { format: 'markdown', capabilityEntries: [{ kind: 'figure', level: 'exact', count: 1 }] }, 'level-mismatch'],
		['missing degradation', { format: 'markdown', capabilityEntries: [{ kind: 'figure', level: 'approximate', count: 1 }] }, 'degradation-mismatch'],
		['degradation count mismatch', { format: 'markdown', capabilityEntries: [{ kind: 'figure', level: 'approximate', count: 2 }], degradations: [{ kind: 'figure', strategy: 'plain-text', count: 1 }] }, 'degradation-mismatch'],
		['strategy mismatch', { format: 'markdown', capabilityEntries: [{ kind: 'figure', level: 'approximate', count: 1 }], degradations: [{ kind: 'figure', strategy: 'omit', count: 1 }] }, 'degradation-mismatch'],
		['degradation without loss capability', { format: 'markdown', capabilityEntries: [{ kind: 'callout', level: 'exact', count: 1 }], degradations: [{ kind: 'callout', strategy: 'plain-text', count: 1 }] }, 'degradation-mismatch'],
	] as const)('fails closed for %s', (_label, input, code) => {
		const result = summarizeExportLoss({ registry: builtinCapabilityRegistry, ...input });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.map((issue) => issue.code)).toContain(code);
	});
});
