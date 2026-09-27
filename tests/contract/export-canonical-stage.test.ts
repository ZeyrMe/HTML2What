import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
	createCanonicalExportStage,
	type CanonicalExportStageHost,
	type CanonicalExportStageInput
} from '../../src/stages/export/canonical-stage';
import { createFilteredContent, createNormalizedContent } from '../../src/core/pipeline/contracts';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const canonicalStagePath = `${repoRoot}/src/stages/export/canonical-stage.ts`;
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const executionPath = `${repoRoot}/src/application/canonical-stage-execution.ts`;

/**
 * RFC-6201 Store C next narrow batch: the export stage contract moved from
 * the compat-style adapter factory (`createStagePorts`) to the explicit
 * canonical stage runner/host contract
 * (src/stages/export/canonical-stage.ts). These tests lock:
 *
 * - `createStagePorts` no longer provides an export port at all;
 * - the canonical stage depends only inward (no application/session/ports/
 *   orchestrator imports);
 * - null-root and skip emit the sanitized-body fallback payload;
 * - a located root produces the canonical stage payload with sanitize/
 *   serialize semantics preserved;
 * - debug-gated removal observability and the profile gate are preserved;
 * - stage errors propagate unchanged (no catching or fallback).
 */

function makeHost(document: Document, overrides: Partial<CanonicalExportStageHost> = {}): CanonicalExportStageHost {
	return {
		doc: document,
		debug: false,
		profile: false,
		effectiveUrl: 'https://example.test/export-stage',
		...overrides
	};
}

function makeInput(
	overrides: Partial<CanonicalExportStageInput> = {}
): CanonicalExportStageInput {
	return {
		metadata: {
			title: 'T',
			description: 'D',
			author: 'A',
			published: 'P',
			site: 'S',
			language: 'en'
		},
		startTime: Date.now(),
		removalSink: createRemovalDiagnosticsSink(false),
		profile: undefined,
		extractorStage: undefined,
		...overrides
	};
}

function normalizedEnvelope(
	document: Document,
	root: Element | null
) {
	const source = { id: 'test', kind: 'explicit' };
	const located = createFilteredContent({ root: null, removedCount: 0 }, {
		stage: 'find',
		payload: { root: null, titleRoot: null, relatedRoots: [], confidence: 0, evidence: [] },
		diagnostics: [],
		source
	} as never, []);
	void located;
	void document;
	return createNormalizedContent({ root, html: '' }, {
		stage: 'filter',
		payload: { root, removedCount: 0 },
		diagnostics: [],
		source
	} as never);
}

describe('RFC-6201 Store C — canonical export stage contract', () => {
	test('fail-closed: createStagePorts no longer provides the export port', () => {
		const portsSource = readFileSync(portsPath, 'utf8');
		expect(portsSource).not.toMatch(/['"`]export['"`]\s*:/);
		expect(portsSource).not.toContain('const exporter');
		expect(portsSource).not.toContain('runExportStagePipeline');
		expect(portsSource).not.toContain('buildCanonicalFallback');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).toContain('return {};');
		// The production execution helper wires the canonical export stage.
		const executionSource = readFileSync(executionPath, 'utf8');
		expect(executionSource).toContain('createCanonicalExportStage');
		expect(executionSource).toContain('export: exportStage');
	});

	test('fail-closed: the canonical export stage depends only inward', () => {
		const source = readFileSync(canonicalStagePath, 'utf8');
		const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(match => match[1]);
		expect(specifiers.length).toBeGreaterThan(0);
		for (const specifier of specifiers as string[]) {
			if (!specifier.startsWith('.')) continue;
			expect(
				specifier.startsWith('./') ||
				specifier === '../canonical-fallback' ||
				specifier === '../../core/pipeline/contracts' ||
				specifier === '../../application/contracts/canonical-extraction',
				`outward import ${specifier}`
			).toBe(true);
		}
		expect(source).not.toMatch(/from\s+'\.\.\/\.\.\/application\/(?!contracts)/);
		expect(source).not.toMatch(/from\s+'[^']*ports/);
		expect(source).not.toMatch(/from\s+'[^']*orchestrator/);
		expect(source).not.toMatch(/from\s+'[^']*extraction-session/);
		expect(source).not.toContain('Defuddle');
	});

	test('behavior: null root emits the sanitized-body fallback payload', () => {
		const document = parseDocument(
			'<!doctype html><html><body><p>fallback words</p><script>evil()</script></body></html>',
			'https://example.test/export-stage'
		);
		const stage = createCanonicalExportStage(makeHost(document), makeInput());
		const result = stage.run(normalizedEnvelope(document, null));

		expect(result.stage).toBe('export');
		expect(result.payload.format).toBe('canonical-stage');
		const value = result.payload.value;
		expect(value.contentHtml).toContain('fallback words');
		expect(value.contentHtml).not.toContain('script');
		expect(value.metadata.language).toBe('en');
	});

	test('behavior: skip emits the fallback payload even with a located root', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="x"><p>located</p></div></body></html>',
			'https://example.test/export-stage'
		);
		const stage = createCanonicalExportStage(makeHost(document), makeInput());
		const root = document.getElementById('x')!;
		const result = stage.skip(normalizedEnvelope(document, root));

		expect(result.stage).toBe('export');
		expect(result.payload.format).toBe('canonical-stage');
		// Skip cannot serialize the located root; the sanitized fallback body
		// is emitted instead (legacy never skips) — identical to the null-root
		// fallback payload for the same document/input.
		const nullRootResult = stage.run(normalizedEnvelope(document, null));
		expect(result.payload.value.contentHtml).toBe(nullRootResult.payload.value.contentHtml);
		expect(result.payload.value.metadata).toEqual(nullRootResult.payload.value.metadata);
	});

	test('behavior: located root produces the canonical stage payload with sanitize/serialize semantics', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="x"><p>hello world</p><script>evil()</script><iframe src="x"></iframe></div></body></html>',
			'https://example.test/export-stage'
		);
		const stage = createCanonicalExportStage(makeHost(document), makeInput());
		const root = document.getElementById('x')!;
		const result = stage.run(normalizedEnvelope(document, root));

		expect(result.payload.format).toBe('canonical-stage');
		const value = result.payload.value;
		expect(value.contentHtml).toContain('hello world');
		expect(value.contentHtml).not.toContain('script');
		expect(value.metadata).toEqual({
			title: 'T', description: 'D', author: 'A', published: 'P', site: 'S'
		});
		const observability = value.observability;
		expect(Object.keys(observability)).toEqual(['wordCount', 'parseMs']);
		expect(observability.wordCount).toBe(2);
	});

	test('behavior: debug gate projects removals observability from the sink', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="y"><p>debug words</p></div></body></html>',
			'https://example.test/export-stage'
		);
		const sink = createRemovalDiagnosticsSink(true);
		const stage = createCanonicalExportStage(makeHost(document, { debug: true }), {
			...makeInput(),
			removalSink: sink
		});
		const root = document.getElementById('y')!;
		const result = stage.run(normalizedEnvelope(document, root));
		const value = result.payload.value;
		expect(value.observability.contentSelector).toContain('#y');
		expect(Array.isArray(value.observability.removals)).toBe(true);
		expect(Array.isArray(value.observability.diagnostics)).toBe(true);
	});

	test('behavior: profile gate attaches the pre-gated profile accumulator', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="z"><p>profiled</p></div></body></html>',
			'https://example.test/export-stage'
		);
		const profile = { findMainContent: 1 };
		const stage = createCanonicalExportStage(
			makeHost(document, { profile: true }),
			{ ...makeInput(), profile }
		);
		const root = document.getElementById('z')!;
		const result = stage.run(normalizedEnvelope(document, root));
		const value = result.payload.value;
		expect(value.observability.profile).toEqual(profile);
	});

	test('behavior: profile flag off keeps the profile accumulator out of the payload', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="z"><p>unprofiled</p></div></body></html>',
			'https://example.test/export-stage'
		);
		const stage = createCanonicalExportStage(
			makeHost(document, { profile: false }),
			{ ...makeInput(), profile: { step: 1 } }
		);
		const root = document.getElementById('z')!;
		const result = stage.run(normalizedEnvelope(document, root));
		const keys = Object.keys(result.payload.value.observability);
		expect(keys).toEqual(['wordCount', 'parseMs']);
	});

	test('errors: stage failures propagate unchanged (no catching, no fallback)', () => {
		const document = parseDocument(
			'<!doctype html><html><body><div id="boom"><p>x</p></div></body></html>',
			'https://example.test/export-stage'
		);
		const sink = {
			snapshot: () => {
				throw new Error('sink boom');
			}
		} as never;
		const stage = createCanonicalExportStage(makeHost(document, { debug: true }), {
			...makeInput(),
			removalSink: sink
		});
		const root = document.getElementById('boom')!;
		expect(() => stage.run(normalizedEnvelope(document, root))).toThrow('sink boom');
	});
});
