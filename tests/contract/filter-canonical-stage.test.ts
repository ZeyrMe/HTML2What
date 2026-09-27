import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
	createCanonicalFilterStage,
	type CanonicalFilterStageInput
} from '../../src/stages/filter/canonical-stage';
import { createCanonicalFindStage } from '../../src/stages/find/canonical-stage';
import type { RecoveredContent } from '../../src/core/pipeline/contracts';
import { createRecoveredContent } from '../../src/core/pipeline/contracts';
import type { RemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

/**
 * RFC-6201 Store C fourth narrow batch: the filter stage contract moved
 * from the compat-style adapter factory (`createStagePorts`) to the
 * explicit canonical stage runner/host contract
 * (src/stages/filter/canonical-stage.ts). These tests lock:
 *
 * - `createStagePorts` no longer provides a filter port at all;
 * - the canonical stage depends only inward (no application/session/ports/
 *   orchestrator imports);
 * - `run` executes the full removal sequence under the frozen profile-step
 *   order and reports the removal-sink delta of this run as `removedCount`;
 * - the host view is exactly `{ debug, url }` and the input view carries
 *   clone/options/metadata/smallImages/removalSink/profileStep by
 *   reference;
 * - a null root produces the null-root passthrough envelope without
 *   reading the sink; `skip` passes the recovered content through with
 *   `removedCount: 0`;
 * - removal errors propagate unchanged (no catching, no fallback root).
 */

const SOURCE_URL = 'https://example.test/filter-canonical-stage';

const metadata = {
	title: 'Article',
	description: 'Article description',
	author: '',
	published: '',
	site: '',
	language: '',
	image: ''
} as const;

const ALL_ON = {
	removeSmallImages: true,
	removeHiddenElements: true,
	removeContentPatterns: true,
	removeExactSelectors: true,
	removePartialSelectors: true,
	removeLowScoring: true
};

function makeSink(): RemovalDiagnosticsSink & { recorded: number } {
	let recorded = 0;
	const sink: RemovalDiagnosticsSink = {
		record(_target, _record) {
			recorded += 1;
		},
		snapshot: () => [],
		size: () => recorded
	};
	Object.defineProperty(sink, 'recorded', { get: () => recorded });
	return sink as RemovalDiagnosticsSink & { recorded: number };
}

function recovered(root: Element | null): RecoveredContent<Element | null> {
	return createRecoveredContent({ root, changes: [] }, {
		stage: 'find',
		source: { id: SOURCE_URL, kind: 'explicit' },
		payload: {
			root,
			titleRoot: null,
			relatedRoots: [],
			confidence: root ? 1 : 0,
			evidence: []
		},
		diagnostics: []
	} as never);
}

describe('RFC-6201 Store C — canonical filter stage contract', () => {
	test('fail-closed: createStagePorts no longer provides the filter port', () => {
		const portsSource = read('src/stages/ports.ts');
		expect(portsSource).not.toMatch(/['"`]filter['"`]\s*:/);
		expect(portsSource).not.toContain('runFilterPipeline');
		expect(portsSource).not.toContain('createFilteredContent');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).toContain('return {};');
		// The production execution helper wires the canonical filter stage.
		const executionSource = read('src/application/canonical-stage-execution.ts');
		expect(executionSource).toContain('createCanonicalFilterStage');
		expect(executionSource).toContain('filter: filterStage');
	});

	test('fail-closed: the canonical filter stage depends only inward', () => {
		const stageSource = read('src/stages/filter/canonical-stage.ts');
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/application\//);
		expect(stageSource).not.toContain('extraction-session');
		expect(stageSource).not.toMatch(/from '\.\.\/ports/);
		expect(stageSource).not.toMatch(/import[^']*stages\/ports/);
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/core\/pipeline\/(orchestrator|runner)/);
		expect(stageSource).toContain('runFilterPipeline');
		expect(stageSource).toContain('createFilteredContent');
	});

	test('run emits the frozen FilteredContent envelope with the sink delta removedCount', () => {
		const doc = parseDocument(
			`<html><body><main><h1>Article</h1><nav><a href="#">Nav link</a></nav><p>Body text.</p></main></body></html>`,
			SOURCE_URL
		);
		const root = doc.querySelector('main')!;
		const sink = makeSink();
		// Pre-existing sink entries are excluded from this run's delta.
		sink.record(root, { step: 'removeHiddenElements', reason: 'test' } as never);
		const filter = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set<string>(),
				removalSink: sink,
				profileStep: <T,>(_name: string, fn: () => T): T => fn()
			}
		);

		const filtered = filter.run(recovered(root));

		expect(Object.isFrozen(filtered)).toBe(true);
		expect(filtered.stage).toBe('filter');
		expect(filtered.payload.root).toBe(root);
		expect(doc.querySelector('nav')).toBeNull();
		expect(filtered.payload.removedCount).toBe(sink.size() - 1);
		expect(filtered.payload.removedCount).toBeGreaterThan(0);
	});

	test('run preserves the frozen removal pass order under profileStep', () => {
		const doc = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>',
			SOURCE_URL
		);
		const steps: string[] = [];
		const filter = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set<string>(),
				removalSink: makeSink(),
				profileStep: <T,>(name: string, fn: () => T): T => {
					steps.push(name);
					return fn();
				}
			}
		);
		filter.run(recovered(doc.querySelector('main')!));

		expect(steps).toEqual([
			'removeSmallImages',
			'removeHiddenElements',
			'removeEyebrowLabel',
			'removeBySelector',
			'removeLowScoring',
			'removeByContentPattern'
		]);
	});

	test('run consumes the injected smallImages set, option gates, metadata, and host url', () => {
		// Option gates all off: no removal pass executes even with a
		// small-image URL set armed.
		const doc = parseDocument(
			'<html><body><main><h1>Article</h1><img src="https://example.test/tiny.png"><p>Body text.</p></main></body></html>',
			SOURCE_URL
		);
		const root = doc.querySelector('main')!;
		const sink = makeSink();
		const filter = createCanonicalFilterStage(
			{ debug: true, url: SOURCE_URL },
			{
				clone: doc,
				options: {
					removeSmallImages: false,
					removeHiddenElements: false,
					removeContentPatterns: false,
					removeExactSelectors: false,
					removePartialSelectors: false,
					removeLowScoring: false
				},
				metadata,
				smallImages: new Set(['src:https://example.test/tiny.png']),
				removalSink: sink,
				profileStep: <T,>(_name: string, fn: () => T): T => fn()
			}
		);
		const filtered = filter.run(recovered(root));
		expect(filtered.payload.removedCount).toBe(0);
		expect(doc.querySelector('img')).not.toBeNull();

		// Small-image removal armed via the injected set.
		const filterOn = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set(['src:https://example.test/tiny.png']),
				removalSink: sink,
				profileStep: <T,>(_name: string, fn: () => T): T => fn()
			}
		);
		const removed = filterOn.run(recovered(root));
		expect(doc.querySelector('img')).toBeNull();
		expect(removed.payload.removedCount).toBe(sink.size());
	});

	test('null root: run passes through without reading the sink; skip keeps the recovered root', () => {
		const doc = parseDocument('<html><body><p>no selected root</p></body></html>', SOURCE_URL);
		const sink = makeSink();
		const filter = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set<string>(),
				removalSink: sink,
				profileStep: <T,>(_name: string, fn: () => T): T => fn()
			}
		);

		const nullRoot = filter.run(recovered(null));
		expect(Object.isFrozen(nullRoot)).toBe(true);
		expect(nullRoot.stage).toBe('filter');
		expect(nullRoot.payload.root).toBeNull();
		expect(nullRoot.payload.removedCount).toBe(0);
		expect(sink.size()).toBe(0);

		const skipped = filter.skip(recovered(doc.querySelector('p')!));
		expect(Object.isFrozen(skipped)).toBe(true);
		expect(skipped.payload.root).toBe(doc.querySelector('p'));
		expect(skipped.payload.removedCount).toBe(0);
		expect(sink.size()).toBe(0);
	});

	test('errors: removal failures propagate unchanged (fail-closed, no fallback root)', () => {
		// A <nav> inside main triggers the selector removal pass, which
		// records into the sink; the throwing sink propagates unchanged.
		const doc = parseDocument(
			'<html><body><main><h1>Article</h1><nav><a href="#">Nav link</a></nav><p>Body text.</p></main></body></html>',
			SOURCE_URL
		);
		const sink: RemovalDiagnosticsSink = {
			record(_target, _record) {
				throw new Error('sink boom');
			},
			snapshot: () => [],
			size: () => 0
		};
		const filter = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set<string>(),
				removalSink: sink,
				profileStep: <T,>(_name: string, fn: () => T): T => fn()
			}
		);
		expect(() => filter.run(recovered(doc.querySelector('main')!))).toThrow('sink boom');
	});

	test('integration: the canonical stage composes with find/recover over a real document', () => {
		const doc = parseDocument(
			`<html><body><article><h1>Article</h1><nav><a href="#">Nav link</a></nav><p>${'Deterministic article body sentence. '.repeat(40)}</p></article></body></html>`,
			SOURCE_URL
		);
		const input = {
			clone: doc,
			options: { contentSelector: 'article' },
			schemaOrgData: undefined,
			metadata,
			smallImages: new Set<string>(),
			removalSink: makeSink(),
			profileStep: <T,>(_name: string, fn: () => T): T => fn(),
			profile: {} as Record<string, number>,
			log: () => {}
		};
		const find = createCanonicalFindStage({
			debug: false,
			source: { id: SOURCE_URL, kind: 'explicit' }
		});
		const located = find.run(input);
		const passthrough = createRecoveredContent(
			{ root: located.payload.root, changes: [] },
			located
		);
		const filter = createCanonicalFilterStage(
			{ debug: false, url: SOURCE_URL },
			{
				clone: doc,
				options: { ...ALL_ON },
				metadata,
				smallImages: new Set<string>(),
				removalSink: input.removalSink,
				profileStep: input.profileStep
			} satisfies CanonicalFilterStageInput
		);
		const filtered = filter.run(passthrough);
		expect(filtered.payload.root?.tagName.toLowerCase()).toBe('article');
		expect(doc.querySelector('nav')).toBeNull();
	});
});
