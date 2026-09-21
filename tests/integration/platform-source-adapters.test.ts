import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import {
	buildPlatformAdapterRegistrations,
	createPlatformAdapterBatchFlags,
	createPlatformSourceDescriptor,
	rollBackPlatformBatch,
	type PlatformAdapterBatch,
	type PlatformAdapterBatchFlags,
	type PlatformExtractorRunnerPort,
	type PlatformSourceDescriptor,
} from '../../src/sources/platform-adapters';
import {
	createSourceProbe,
	type SourceDomHint,
} from '../../src/sources/selection/contracts';
import { loadSourceDocument } from '../../src/sources/selection/orchestrator';

const URL_BY_BATCH: Record<PlatformAdapterBatch, string> = {
	selector: 'https://selector.test/article',
	'sync-content': 'https://sync.test/article',
	'async-api': 'https://api.test/article',
};

const HOST_BY_BATCH: Record<PlatformAdapterBatch, string> = {
	selector: 'selector.test',
	'sync-content': 'sync.test',
	'async-api': 'api.test',
};

function descriptor(batch: PlatformAdapterBatch): PlatformSourceDescriptor {
	const result = createPlatformSourceDescriptor({
		extractorId: `fixture-${batch}`,
		batch,
		hostPatterns: [HOST_BY_BATCH[batch]],
		urlSubstrings: [],
		requiredDomHints: [],
		matchAnyHost: false,
		specificity: 50,
		priority: 50,
		requirements: batch === 'async-api' ? ['network'] : [],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function flags(
	selector: 'legacy' | 'new' = 'legacy',
	syncContent: 'legacy' | 'new' = 'legacy',
	asyncApi: 'legacy' | 'new' = 'legacy',
): PlatformAdapterBatchFlags {
	const result = createPlatformAdapterBatchFlags({
		selector,
		'sync-content': syncContent,
		'async-api': asyncApi,
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function probe(batch: PlatformAdapterBatch, withNetwork = true) {
	const result = createSourceProbe({
		url: URL_BY_BATCH[batch],
		capabilities: withNetwork && batch === 'async-api' ? ['network'] : [],
		domHints: [] as SourceDomHint[],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function parseHtml(html: string): unknown {
	return parseDocument(
		`<!doctype html><html><body>${html}</body></html>`,
		'https://adapter-output.test/content',
	);
}

function build(
	batch: PlatformAdapterBatch,
	mode: 'legacy' | 'new',
	runLegacyExtractor: PlatformExtractorRunnerPort,
) {
	const document = parseDocument(
		'<!doctype html><html><body><article id="article">DOM fallback</article></body></html>',
		URL_BY_BATCH[batch],
	);
	const result = buildPlatformAdapterRegistrations({
		descriptors: [descriptor(batch)],
		flags:
			batch === 'selector'
				? flags(mode)
				: batch === 'sync-content'
					? flags('legacy', mode)
					: flags('legacy', 'legacy', mode),
		ports: { runLegacyExtractor, parseHtml },
		workingDocument: document,
		urlSource: 'explicit',
	});
	if (!result.ok) throw new Error(result.error.message);
	return { result: result.value, document };
}

function successResult(result: Awaited<ReturnType<typeof loadSourceDocument>>) {
	expect(result.status).toBe('success');
	if (result.status !== 'success') throw new Error('expected a successful source load');
	return result;
}

describe.each([
	['selector', { contentSelector: '#article' }],
	['sync-content', { contentHtml: '<article>sync content</article>' }],
	['async-api', { contentHtml: '<article>async API content</article>' }],
] as const)('RFC-4406 Story B platform source adapter (%s)', (batch, extracted) => {
	test('loads a successful source through the batch-specific adapter', async () => {
		const calls: string[] = [];
		const built = build(batch, 'new', (input) => {
			calls.push(input.extractorId);
			return extracted;
		});
		const result = successResult(
			await loadSourceDocument({
				probe: probe(batch),
				adapters: built.result.registrations,
			}),
		);

		expect(result.adapterId).toBe(`defuddle.platform.fixture-${batch}`);
		expect(result.viaDomFallback).toBe(false);
		expect(result.document.source.kind).toBe('extractor');
		expect(calls).toEqual([`fixture-${batch}`]);
		if (batch === 'selector') {
			expect(result.document.document).toBe(built.document);
			expect((result.document.document as Document).querySelector('#article')?.textContent).toBe(
				'DOM fallback',
			);
		}
	});

	test('falls back to the DOM when the batch adapter fails', async () => {
		const built = build(batch, 'new', () => {
			throw new Error(`${batch} runner failure`);
		});
		const result = successResult(
			await loadSourceDocument({
				probe: probe(batch),
				adapters: built.result.registrations,
			}),
		);

		expect(result.adapterId).toBe('defuddle.dom');
		expect(result.viaDomFallback).toBe(true);
		expect(result.document.source.kind).toBe('dom');
		expect(result.attempts.map((attempt) => attempt.status)).toEqual(['failed', 'success']);
	});
});

test('keeps every batch independently switchable and rollback-scoped', () => {
	const allNew = flags('new', 'new', 'new');
	const rolledBack = rollBackPlatformBatch(allNew, 'async-api');
	if (!rolledBack.ok) throw new Error(rolledBack.error.message);

	const documents = ['selector', 'sync-content', 'async-api'] as const;
	const result = buildPlatformAdapterRegistrations({
		descriptors: documents.map(descriptor),
		flags: rolledBack.value,
		ports: { runLegacyExtractor: () => ({ contentHtml: '<p>x</p>' }), parseHtml },
		workingDocument: parseDocument('<html><body></body></html>', 'https://flags.test/page'),
	});
	if (!result.ok) throw new Error(result.error.message);

	expect(result.value.batches).toEqual([
		{ batch: 'selector', mode: 'new', registered: ['defuddle.platform.fixture-selector'], deferred: [] },
		{ batch: 'sync-content', mode: 'new', registered: ['defuddle.platform.fixture-sync-content'], deferred: [] },
		{ batch: 'async-api', mode: 'legacy', registered: [], deferred: ['fixture-async-api'] },
	]);
	expect(result.value.registrations.map((registration) => registration.id)).toEqual([
		'defuddle.platform.fixture-selector',
		'defuddle.platform.fixture-sync-content',
		'defuddle.dom',
	]);
});

test('falls back to DOM when async API capability is unavailable', async () => {
	const built = build('async-api', 'new', () => ({ contentHtml: '<p>must not run</p>' }));
	const result = successResult(
		await loadSourceDocument({
			probe: probe('async-api', false),
			adapters: built.result.registrations,
		}),
	);

	expect(result.adapterId).toBe('defuddle.dom');
	expect(result.selection.rejections).toContainEqual(
		expect.objectContaining({
			adapterId: 'defuddle.platform.fixture-async-api',
			reason: 'missing-requirements',
		}),
	);
});

test('rejects Markdown/Profile impostors at the source boundary', () => {
	const built = build('selector', 'new', () => ({ contentSelector: '#article' }));
	const malformedBuilder = buildPlatformAdapterRegistrations({
		descriptors: [descriptor('selector')],
		flags: flags('new'),
		ports: { runLegacyExtractor: () => ({ contentSelector: '#article' }), parseHtml },
		workingDocument: parseDocument('<html><body></body></html>', 'https://selector.test/article'),
		markdown: '# forbidden',
	});
	const malformedProbe = createSourceProbe({
		url: 'https://selector.test/article',
		capabilities: [],
		domHints: [],
		profile: { title: 'forbidden' },
	});

	expect(built.result.registrations.at(-1)?.id).toBe('defuddle.dom');
	expect(malformedBuilder).toMatchObject({ ok: false, error: { code: 'undeclared-field' } });
	expect(malformedProbe).toMatchObject({ ok: false, error: { code: 'impostor-content' } });
});

test('reports all-legacy mode without registering platform adapters', () => {
	const result = buildPlatformAdapterRegistrations({
		descriptors: [descriptor('selector'), descriptor('sync-content'), descriptor('async-api')],
		flags: flags(),
		ports: { runLegacyExtractor: () => ({ contentHtml: '<p>legacy</p>' }), parseHtml },
		workingDocument: parseDocument('<html><body></body></html>', 'https://legacy.test/page'),
	});
	if (!result.ok) throw new Error(result.error.message);

	expect(result.value.registrations.map((registration) => registration.id)).toEqual(['defuddle.dom']);
	expect(result.value.batches.every((batch) => batch.registered.length === 0)).toBe(true);
});
