import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runFilterPipeline } from '../../src/stages/filter/pipeline';
import { createCanonicalFilterStage } from '../../src/stages/filter/canonical-stage';
import { createStagePorts, type PipelineAttemptInput } from '../../src/stages/ports';
import { createCanonicalFindStage } from '../../src/stages/find/canonical-stage';
import type { RemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

const metadata = {
	title: 'Article',
	description: '',
	author: '',
	published: '',
	site: '',
	language: '',
	image: ''
} as const;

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

function makeInput(overrides: Partial<Parameters<typeof runFilterPipeline>[1]> = {}) {
	return {
		clone: parseDocument('<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>'),
		options: {
			removeSmallImages: true,
			removeHiddenElements: true,
			removeContentPatterns: true,
			removeExactSelectors: true,
			removePartialSelectors: true,
			removeLowScoring: true
		},
		metadata,
		smallImages: new Set<string>(),
		removalSink: makeSink(),
		profileStep: <T,>(name: string, fn: () => T): T => fn(),
		host: { debug: false, url: 'https://example.com/article' },
		...overrides
	};
}

describe('RFC-6201 filter-stage pipeline boundary', () => {
	test('owns the complete removal sequence with stable step order and removedCount delta', () => {
		const input = makeInput();
		const root = input.clone.querySelector('main')!;
		const steps: string[] = [];
		const profileStep = <T,>(name: string, fn: () => T): T => {
			steps.push(name);
			return fn();
		};
		const sink = makeSink();
		// Pre-existing sink entries are excluded from this run's count.
		sink.record(root, { step: 'removeHiddenElements', reason: 'test' } as never);

		const result = runFilterPipeline(root, {
			...input,
			removalSink: sink,
			profileStep
		});

		expect(result.root).toBe(root);
		expect(steps).toEqual([
			'removeSmallImages',
			'removeHiddenElements',
			'removeEyebrowLabel',
			'removeBySelector',
			'removeLowScoring',
			'removeByContentPattern'
		]);
		// No additional removals fired on this inert fixture.
		expect(result.removedCount).toBe(0);
		expect(sink.size()).toBe(1);
	});

	test('options gates: every step is skipped when its gate is off', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const steps: string[] = [];
		const result = runFilterPipeline(root, {
			clone: document,
			options: {
				removeSmallImages: false,
				removeHiddenElements: false,
				removeContentPatterns: false,
				removeExactSelectors: false,
				removePartialSelectors: false,
				removeLowScoring: false
			},
			metadata,
			smallImages: new Set(['https://example.com/tiny.png']),
			removalSink: makeSink(),
			profileStep: (name, fn) => {
				steps.push(name);
				return fn();
			},
			host: { debug: false, url: 'https://example.com/article' }
		});

		// profileStep wrappers still run, but no removal pass executes.
		expect(steps).toEqual([
			'removeSmallImages',
			'removeHiddenElements',
			'removeEyebrowLabel',
			'removeBySelector',
			'removeLowScoring',
			'removeByContentPattern'
		]);
		expect(result.removedCount).toBe(0);
		expect(document.querySelector('main')).toBe(root);
	});

	test('removal count reflects sink growth caused by the pipeline', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><nav><a href="#">Nav link</a></nav><p>Body text.</p></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const result = runFilterPipeline(root, {
			clone: document,
			options: {
				removeSmallImages: false,
				removeHiddenElements: false,
				removeContentPatterns: false,
				removeExactSelectors: true,
				removePartialSelectors: false,
				removeLowScoring: false
			},
			metadata,
			smallImages: new Set<string>(),
			removalSink: makeSink(),
			profileStep: (name, fn) => fn(),
			host: { debug: false, url: 'https://example.com/article' }
		});

		expect(result.removedCount).toBeGreaterThan(0);
		expect(document.querySelector('nav')).toBeNull();
	});

	test('the port only wires the filter pipeline, canonical envelope, and skip', () => {
		const portsSource = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const pipelineSource = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(portsSource).not.toMatch(/['"`]filter['"`]\s*:/);
		expect(portsSource).not.toContain('runFilterPipeline');
		expect(portsSource).not.toContain('createFilteredContent');
		for (const legacySymbol of [
			'removeSmallImages',
			'removeHiddenElements',
			'removeEyebrowLabel',
			'removeBySelector',
			'scoreAndRemove',
			'removeByContentPattern',
			'removalsBefore'
		]) {
			expect(portsSource).not.toContain(legacySymbol);
		}
		expect(pipelineSource).toContain('export interface FilterPipelineInput');
		expect(pipelineSource).not.toMatch(/from ['"]\.\.\/\.\.\/application\//);
		expect(pipelineSource).not.toMatch(/from ['"][^'"]*stages\/ports/);
		expect(pipelineSource).not.toMatch(/ExtractionSession|DefuddleResponse|orchestrator/);
	});

	test('null-root passthrough and skip semantics remain owned by the canonical port', () => {
		const document = parseDocument('<html><body><p>no selected root</p></body></html>');
		const input = {
			clone: document,
			options: {},
			schemaOrgData: undefined,
			metadata,
			smallImages: new Set<string>(),
			extractorStage: undefined,
			profileStep: <T,>(_name: string, fn: () => T): T => fn(),
			profile: {},
			doProfile: false,
			startTime: Date.now(),
			coverImage: { current: '' },
			mediaResourceBridge: { inputs: [] },
			removalSink: makeSink() as never,
			log: () => {}
		} as PipelineAttemptInput;
		const host = {
			debug: false,
			doc: document,
			sourceDoc: document,
			context: {
				input: { html: '<html></html>', url: 'https://example.com' },
				options: {},
				source: { url: 'https://example.com', urlSource: 'explicit' },
				diagnostics: [],
				timings: []
			},
			options: {}
		} as Parameters<typeof createStagePorts>[0];
		const ports = createStagePorts(host, input);
		const find = createCanonicalFindStage({
			debug: false,
			source: { id: host.context.source.url ?? 'no-url', kind: host.context.source.urlSource }
		});
		const located = find.skip(input);
		const recovered = ports.recover.run(located);
		const filter = createCanonicalFilterStage(
			{ debug: false, url: 'https://example.com' },
			{
				clone: input.clone,
				options: input.options,
				metadata: input.metadata,
				smallImages: input.smallImages,
				removalSink: input.removalSink,
				profileStep: input.profileStep
			}
		);

		const nullRoot = filter.run(recovered);
		expect(nullRoot.payload.root).toBeNull();
		expect(nullRoot.payload.removedCount).toBe(0);

		const withRoot = ports.recover.run(
			find.run(input)
		);
		const skipped = filter.skip(withRoot);
		expect(skipped.payload.root).toBe(withRoot.payload.root);
		expect(skipped.payload.removedCount).toBe(0);
	});
});
