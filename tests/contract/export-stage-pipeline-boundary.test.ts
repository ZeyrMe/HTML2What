import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { runExportStagePipeline } from '../../src/stages/export/stage';
import { mergeExtractorStageCanonical } from '../../src/stages/canonical-extractor-merge';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const stagePath = `${repoRoot}/src/stages/export/stage.ts`;

describe('RFC-6201 Story C — export-stage canonical payload boundary', () => {
	test('ownership: export/stage exports the canonical payload assembly helper', () => {
		expect(typeof runExportStagePipeline).toBe('function');
		const source = readFileSync(stagePath, 'utf8');
		expect(source).toContain('export function runExportStagePipeline');
		expect(source).not.toContain('buildCanonicalFallback');
	});

	test('fail-closed: the helper depends only inward (export siblings, stage contracts, diagnostics, utils, find selector)', () => {
		const source = readFileSync(stagePath, 'utf8');
		const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(match => match[1]);
		expect(specifiers.length).toBeGreaterThan(0);
		const allowed = [
			'../../application/contracts/canonical-extraction',
			'../canonical-input',
			'../../diagnostics/removal-sink',
			'../find/locate',
			'../canonical-extractor-merge',
			'./sanitize-content',
			'../../diagnostics/aggregate',
			'../../utils'
		];
		for (const specifier of specifiers as string[]) {
			expect(allowed, `unexpected import ${specifier}`).toContain(specifier);
		}
		// The helper must not depend on the ports module or the orchestrator.
		expect(source).not.toMatch(/from\s+'\.\.\/ports/);
		expect(source).not.toMatch(/orchestrator/);
	});

	test('fail-closed: the canonical export stage wires the helper; ports no longer owns export', () => {
		const portsSource = readFileSync(portsPath, 'utf8');
		const canonicalStagePath = `${repoRoot}/src/stages/export/canonical-stage.ts`;
		const canonicalStageSource = readFileSync(canonicalStagePath, 'utf8');
		// The compat adapter factory no longer wires the export stage at all.
		expect(portsSource).not.toMatch(/runExportStagePipeline/);
		expect(portsSource).not.toMatch(/\.\/export\/stage/);
		expect(portsSource).not.toContain('buildCanonicalFallback');
		expect(portsSource).not.toContain('createExportedOutput');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).toContain('return {};');
		// The canonical export stage module owns the wiring: helper call, the
		// null-root fallback, envelope, and skip semantics.
		expect(canonicalStageSource).toMatch(/import\s*\{\s*runExportStagePipeline/);
		expect(canonicalStageSource).toContain('runExportStagePipeline(mainContent as HTMLElement');
		expect(canonicalStageSource).toContain('buildCanonicalFallback');
		expect(canonicalStageSource).toContain('createExportedOutput');
		// The assembly machinery stays out of both wiring modules.
		for (const source of [portsSource, canonicalStageSource]) {
			expect(source).not.toContain('sanitizeStageContent');
			expect(source).not.toContain('countHtmlWords');
			expect(source).not.toContain('createDiagnosticAggregator');
			expect(source).not.toContain('aggregateRemovalSnapshot');
			expect(source).not.toContain('mergeExtractorStageCanonical');
			expect(source).not.toContain('getElementSelector');
		}
	});

	test('fail-closed: the production execution helper keeps the profile gate in the export wiring', () => {
		const executionSource = readFileSync(
			`${repoRoot}/src/application/canonical-stage-execution.ts`,
			'utf8'
		);
		expect(executionSource).toContain('profile: host.options.profile ? input.profile : undefined');
	});

	test('behavior: helper assembles the canonical payload with locked field order and gates', () => {
		const document = parseDocument(
			'<body><div id="x"><p>hello world</p><script>evil()</script></div></body>'
		);
		const root = document.getElementById('x')! as HTMLElement;
		const profile: Record<string, number> = { findMainContent: 1 };
		const result = runExportStagePipeline(root, {
			metadata: { title: 'T', description: 'D', author: 'A', published: 'P', site: 'S' },
			startTime: Date.now() - 5,
			removalSink: { snapshot: () => [] } as never,
			profile,
			extractorStage: undefined,
			host: { doc: document, debug: false, profile: false }
		});

		expect(result.contentHtml).not.toContain('script');
		expect(result.metadata).toEqual({
			title: 'T', description: 'D', author: 'A', published: 'P', site: 'S'
		});
		expect(Object.keys(result)).toEqual(['contentHtml', 'metadata', 'observability']);
		expect(Object.keys(result.metadata)).toEqual(['title', 'description', 'author', 'published', 'site']);
		expect(Object.keys(result.observability)).toEqual(['wordCount', 'parseMs']);
		expect(result.observability.wordCount).toBe(2);
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(5);
	});

	test('behavior: debug gate adds selector/removals/diagnostics; profile gate adds profile', () => {
		const document = parseDocument('<body><div id="y"><p>a</p></div></body>');
		const root = document.getElementById('y')! as HTMLElement;
		const result = runExportStagePipeline(root, {
			metadata: { title: 'T', description: '', author: '', published: '', site: '' },
			startTime: Date.now(),
			removalSink: { snapshot: () => [] } as never,
			profile: { step: 1 },
			extractorStage: undefined,
			host: { doc: document, debug: true, profile: true }
		});

		const keys = Object.keys(result.observability);
		expect(keys).toEqual(['wordCount', 'parseMs', 'contentSelector', 'removals', 'diagnostics', 'profile']);
		expect(result.observability.contentSelector).toContain('#y');
		expect(result.observability.removals).toEqual([]);
		const observability = result.observability as typeof result.observability & { profile?: unknown };
		expect(observability.profile).toEqual({ step: 1 });
	});

	test('behavior: extractor-stage merge semantics preserved through the helper', () => {
		const document = parseDocument('<body><div id="z"><p>hi</p></div></body>');
		const root = document.getElementById('z')! as HTMLElement;
		const merged = runExportStagePipeline(root, {
			metadata: { title: 'Old', description: '', author: '', published: '', site: '' },
			startTime: Date.now(),
			removalSink: { snapshot: () => [] } as never,
			profile: undefined,
			extractorStage: { variables: { title: 'New', foo: 'bar' }, extractorType: 'test' },
			host: { doc: document, debug: false, profile: false }
		});
		expect(merged.metadata.title).toBe('New');
		expect(merged.extractorType).toBe('test');
		expect(merged.variables).toEqual({ foo: 'bar' });

		// Same merge function, same projection: sanity lock against the module.
		expect(typeof mergeExtractorStageCanonical).toBe('function');
	});
});
