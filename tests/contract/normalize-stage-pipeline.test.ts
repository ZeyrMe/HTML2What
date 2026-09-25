import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runNormalizePipeline } from '../../src/stages/normalize/stage';
import { createStagePorts, type PipelineAttemptInput } from '../../src/stages/ports';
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

function makeRunInput(document: Document): Parameters<typeof runNormalizePipeline>[1] {
	return {
		metadata,
		profileStep: <T,>(name: string, fn: () => T): T => fn(),
		subProfile: undefined,
		mediaResourceBridge: { inputs: [] },
		coverImage: { current: '' },
		host: {
			sourceDoc: document,
			doc: document,
			debug: false,
			effectiveUrl: 'https://example.com/page',
			sourceUrl: 'https://example.com/page'
		}
	};
}

describe('RFC-6201 normalize-stage pipeline boundary', () => {
	test('owns the complete normalize sequence with stable step and payload order', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const steps: string[] = [];
		const result = runNormalizePipeline(root, {
			...makeRunInput(document),
			profileStep: (name, fn) => {
				steps.push(name);
				return fn();
			}
		});

		expect(result.root).toBe(root);
		expect(result.html).toBe('');
		expect(steps).toEqual(['normalizeContent', 'resolveRelativeUrls']);
	});

	test('resolveRelativeUrls uses the working doc (<base href>) while normalizeContent keeps the live source doc', () => {
		// The working doc carries the <base href>; the live source doc does
		// not. URL resolution must consult the doc argument (base wins), not
		// the source doc argument.
		const working = parseDocument(
			'<!doctype html><html><head><base href="https://cdn.example.com/assets/"></head>' +
				'<body><main><h1>Article</h1><p><a href="file.html">f</a></p></main></body></html>',
			'https://example.com/page'
		);
		const live = parseDocument(
			'<!doctype html><html><body><main><p>live</p></main></body></html>',
			'https://example.com/page'
		);
		const root = working.querySelector('main')!;
		const result = runNormalizePipeline(root, {
			...makeRunInput(working),
			host: {
				sourceDoc: live,
				doc: working,
				debug: false,
				effectiveUrl: 'https://example.com/page',
				sourceUrl: 'https://example.com/page'
			}
		});

		expect(result.root).toBe(root);
		// Base from the working doc wins over the effective URL.
		expect(result.root.querySelector('a')!.getAttribute('href')).toBe(
			'https://cdn.example.com/assets/file.html'
		);
	});

	test('relative URLs are resolved against the effective URL', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p><img src="pic.png"><a href="/docs/x">x</a></p></main></body></html>'
		);
		const root = document.querySelector('main')!;
		runNormalizePipeline(root, makeRunInput(document));

		expect(root.querySelector('a')!.getAttribute('href')).toBe('https://example.com/docs/x');
	});

	test('subProfile accumulator is wired into the normalize algorithm steps', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const subProfile: Record<string, number> = {};
		runNormalizePipeline(root, {
			...makeRunInput(document),
			subProfile
		});

		expect(Object.keys(subProfile).length).toBeGreaterThan(0);
		expect(Object.keys(subProfile)).toContain('standardizeDropCaps');
		for (const duration of Object.values(subProfile)) {
			expect(duration).toBeGreaterThanOrEqual(0);
		}
	});

	test('cover image matching the bridge current is removed and the upgrade commits back', () => {
		// The img src is relative: it only matches the bridge URL after
		// resolveRelativeUrls has run, which also locks the resolve-before-
		// cover order. The initial bridge value (http) differs from the
		// resolved src (https), so the commit must upgrade it.
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p><img src="cover.jpg"></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const coverImage = { current: 'http://example.com/cover.jpg' };
		const result = runNormalizePipeline(root, {
			...makeRunInput(document),
			coverImage
		});

		expect(result.root).toBe(root);
		expect(root.querySelector('img')).toBeNull();
		expect(coverImage.current).toBe('https://example.com/cover.jpg');
	});

	test('cover image inside a captioned figure is kept and only the upgrade commits', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><figure><img src="cover.jpg"><figcaption>Fig.</figcaption></figure></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const coverImage = { current: 'https://example.com/cover.jpg' };
		runNormalizePipeline(root, {
			...makeRunInput(document),
			coverImage
		});

		expect(root.querySelector('img')).not.toBeNull();
		expect(coverImage.current).toBe('https://example.com/cover.jpg');
	});

	test('media resource bridge feeds the dedup pass; figure duplicates collapse to the best image', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1>' +
				'<figure>' +
				'<img src="https://cdn.example.com/img/w:100/chart.jpg" alt="chart">' +
				'<img src="https://cdn.example.com/img/w:800/chart.jpg" alt="chart">' +
				'</figure></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const bridge = {
			inputs: [{ url: 'https://cdn.example.com/img/w:800/chart.jpg', alt: 'chart' }]
		} as { inputs: readonly import('../../src/profile/resources').ResourceInput[] };
		runNormalizePipeline(root, {
			...makeRunInput(document),
			mediaResourceBridge: bridge
		});

		const imgs = Array.from(root.querySelectorAll('figure img'));
		expect(imgs).toHaveLength(1);
		expect(imgs[0]!.getAttribute('src')).toBe('https://cdn.example.com/img/w:800/chart.jpg');
	});

	test('debug mode runs the same sequence', () => {
		const document = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p><object></object></main></body></html>'
		);
		const root = document.querySelector('main')!;
		const steps: string[] = [];
		runNormalizePipeline(root, {
			...makeRunInput(document),
			host: {
				sourceDoc: document,
				doc: document,
				debug: true,
				effectiveUrl: 'https://example.com/page',
				sourceUrl: 'https://example.com/page'
			},
			profileStep: (name, fn) => {
				steps.push(name);
				return fn();
			}
		});
		expect(steps).toEqual(['normalizeContent', 'resolveRelativeUrls']);
	});

	test('the port only wires the normalize pipeline, canonical envelope, and skip', () => {
		const portsSource = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const pipelineSource = readFileSync(join(srcRoot, 'stages/normalize/stage.ts'), 'utf8');
		expect(portsSource).toContain("from './normalize/stage'");
		expect(portsSource).toContain('runNormalizePipeline(contentElement');
		for (const legacySymbol of [
			'normalizeContent(',
			'resolveRelativeUrls(',
			'deduplicateMediaImages(',
			'removeCoverImage(',
			"from './normalize/pipeline'",
			"from './normalize/urls'",
			"from './normalize/media-resources'"
		]) {
			expect(portsSource).not.toContain(legacySymbol);
		}
		expect(pipelineSource).toContain('export interface NormalizePipelineInput');
		expect(pipelineSource).toContain('export function runNormalizePipeline');
		// Inward dependencies only: no application layer, no reverse port
		// import, no session/response/facade/orchestrator references.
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
			removalSink: { size: () => 0 } as never,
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
		const located = ports.find.skip(input);
		const recovered = ports.recover.run(located);
		const filtered = ports.filter.run(recovered);

		const nullRoot = ports.normalize.run(filtered);
		expect(nullRoot.payload.root).toBeNull();
		expect(nullRoot.payload.html).toBe('');

		// With a located root, skipping normalize leaves the filtered
		// content untouched and serializes nothing.
		const rootDocument = parseDocument(
			'<html><body><main><h1>Article</h1><p>Body text.</p></main></body></html>'
		);
		const rootInput: PipelineAttemptInput = {
			...input,
			clone: rootDocument,
			options: { contentSelector: 'main' }
		} as PipelineAttemptInput;
		const rootHost = { ...host, doc: rootDocument, sourceDoc: rootDocument };
		const rootPorts = createStagePorts(rootHost as Parameters<typeof createStagePorts>[0], rootInput);
		const found = rootPorts.find.run(rootInput);
		const recoveredRoot = rootPorts.recover.run(found);
		const filteredRoot = rootPorts.filter.run(recoveredRoot);

		const skipped = rootPorts.normalize.skip(filteredRoot);
		expect(skipped.payload.root).toBe(filteredRoot.payload.root);
		expect(skipped.payload.html).toBe('');
	});
});
