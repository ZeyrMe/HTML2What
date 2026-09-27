import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runRecoverPipeline } from '../../src/stages/recover/pipeline';
import { createStagePorts, type PipelineAttemptInput } from '../../src/stages/ports';
import { createCanonicalFindStage } from '../../src/stages/find/canonical-stage';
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

describe('RFC-6201 recover-stage pipeline boundary', () => {
	test('owns the complete recover sequence with stable step and change order', () => {
		const document = parseDocument('<main><h1>Article</h1><p>Body text.</p></main>');
		const root = document.querySelector('main')!;
		const steps: string[] = [];
		const bridge = { inputs: [] as readonly import('../../src/profile/resources').ResourceInput[] };
		const result = runRecoverPipeline(root, {
			clone: document,
			metadata,
			profileStep: (name, fn) => {
				steps.push(name);
				return fn();
			},
			mediaResourceBridge: bridge,
			sourceUrl: 'https://example.com/article'
		});

		expect(result.root).toBe(root);
		expect(result.changes).toEqual([]);
		expect(steps).toEqual([
			'removeMetadataBlock',
			'adoptExternalFootnotes',
			'recoverFootnotes',
			'standardizeFootnotes',
			'recoverCallouts',
			'recoverMath',
			'recoverCode',
			'recoverMedia'
		]);
		expect(bridge.inputs).toEqual([]);
	});

	test('the port only wires the recover pipeline and canonical envelope', () => {
		const portsSource = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const pipelineSource = readFileSync(join(srcRoot, 'stages/recover/pipeline.ts'), 'utf8');
		expect(portsSource).toContain("from './recover/pipeline'");
		expect(portsSource).toContain('runRecoverPipeline(contentElement');
		for (const legacySymbol of [
			'recoverMetadataBlockFamily',
			'adoptExternalFootnotes',
			'recoverFootnoteFamily',
			'recoverCalloutFamily',
			'recoverMathFamily',
			'recoverCodeFamily',
			'recoverMediaFamily',
			'standardizeFootnotes'
		]) {
			expect(portsSource).not.toContain(legacySymbol);
		}
		expect(pipelineSource).toContain('export interface RecoverPipelineInput');
		expect(pipelineSource).not.toMatch(/from ['"]\.\.\/\.\.\/application\//);
		expect(pipelineSource).not.toMatch(/from ['"][^'"]*stages\/ports/);
	});

	test('source boundary is fail-closed: only sibling, normalize-footnotes, canonical-input and profile-resource imports', () => {
		const pipelineSource = readFileSync(join(srcRoot, 'stages/recover/pipeline.ts'), 'utf8');
		const imports = [...pipelineSource.matchAll(/from '([^']+)';/g)].map((m) => m[1]!);
		expect(imports.length).toBeGreaterThan(0);
		for (const specifier of imports) {
			expect(specifier.startsWith('./') || specifier.startsWith('../')).toBe(true);
			expect(specifier).not.toMatch(/application|session|ports|Defuddle|compat|legacy/);
		}
		// Positive allowlist: the pipeline may import only from these roots.
		const allowed = [
			'../canonical-input',
			'../normalize/footnotes',
			'../../profile/resources'
		];
		for (const specifier of imports) {
			if (specifier.startsWith('./')) continue;
			expect(allowed).toContain(specifier);
		}
		// No default-export / class entry points from the hard-fork surface.
		expect(pipelineSource).not.toMatch(/export (default|class)/);
	});

	test('null-root semantics remain owned by the canonical port', () => {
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
		const find = createCanonicalFindStage({
			debug: false,
			source: { id: host.context.source.url ?? 'no-url', kind: host.context.source.urlSource }
		});
		const located = find.skip(input);
		const recovered = ports.recover.run(located);
		expect(recovered.payload.root).toBeNull();
		expect(recovered.payload.changes).toEqual([]);
	});
});
