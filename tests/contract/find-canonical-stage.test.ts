import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
	createCanonicalFindStage,
	type CanonicalFindStageHost,
	type CanonicalFindStagePipelineInput
} from '../../src/stages/find/canonical-stage';
import type { PipelineAttemptInput, StageHost } from '../../src/stages/ports';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const canonicalStagePath = `${repoRoot}/src/stages/find/canonical-stage.ts`;
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const executionPath = `${repoRoot}/src/application/canonical-stage-execution.ts`;

/**
 * RFC-6201 Store C third narrow batch: the find stage contract moved from
 * the compat-style adapter factory (`createStagePorts`) to the explicit
 * canonical stage runner/host contract
 * (src/stages/find/canonical-stage.ts). These tests lock:
 *
 * - `createStagePorts` no longer provides a find port at all;
 * - the canonical stage depends only inward (no application/session/ports/
 *   orchestrator imports);
 * - `run` executes the locate sequence under the `findMainContent` profile
 *   step and emits the frozen `LocatedContent` envelope carrying the host
 *   source reference (contentSelector, scored fallback, and schema.org
 *   text-refinement legs preserved);
 * - a null root (nothing located) keeps confidence 0 and the source
 *   envelope; `skip` locates nothing with the `find-skipped` evidence;
 * - locate errors propagate unchanged (no catching or fallback root).
 */

const SOURCE_URL = 'https://example.test/find-canonical-stage';

function makeHost(overrides: Partial<CanonicalFindStageHost> = {}): CanonicalFindStageHost {
	return {
		debug: false,
		source: { id: SOURCE_URL, kind: 'explicit' },
		...overrides
	};
}

function makeInput(
	document: Document,
	overrides: Partial<CanonicalFindStagePipelineInput> = {}
): CanonicalFindStagePipelineInput {
	return {
		clone: document,
		options: {},
		schemaOrgData: undefined,
		profileStep: <T,>(_name: string, fn: () => T): T => fn(),
		log: () => {},
		...overrides
	};
}

/** Test-only stub clone: an element-less document view (single assertion). */
function stubDocument(querySelector: Document['querySelector']): Document {
	const stub: Partial<Document> = {
		querySelector,
		documentElement: undefined,
		body: undefined
	};
	return stub as Document;
}

describe('RFC-6201 Store C — canonical find stage contract', () => {
	test('fail-closed: createStagePorts no longer provides the find port', () => {
		const portsSource = readFileSync(portsPath, 'utf8');
		expect(portsSource).not.toMatch(/['"`]find['"`]\s*:/);
		expect(portsSource).not.toContain('locateMainContentElement');
		expect(portsSource).not.toContain('createLocatedContent');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).toContain('return {};');
		// The production execution helper wires the canonical find stage.
		const executionSource = readFileSync(executionPath, 'utf8');
		expect(executionSource).toContain('createCanonicalFindStage');
		expect(executionSource).toContain('find: findStage');
	});

	test('fail-closed: the canonical find stage depends only inward', () => {
		const stageSource = readFileSync(canonicalStagePath, 'utf8');
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/application\//);
		expect(stageSource).not.toContain('extraction-session');

		expect(stageSource).not.toMatch(/from '\.\.\/ports/);
		expect(stageSource).not.toMatch(/import[^']*stages\/ports/);
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/core\/pipeline\/(orchestrator|runner)/);
		expect(stageSource).toContain('locateMainContentElement');
		expect(stageSource).toContain('createLocatedContent');
	});

	test('run emits the frozen LocatedContent envelope with the host source', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article><p>${'Deterministic article body sentence. '.repeat(60)}</p></article>
		</body></html>`, SOURCE_URL);
		const find = createCanonicalFindStage(makeHost());
		const located = find.run(makeInput(doc));

		expect(Object.isFrozen(located)).toBe(true);
		expect(located.stage).toBe('find');
		expect(located.source).toEqual({ id: SOURCE_URL, kind: 'explicit' });
		expect(located.payload.root?.tagName.toLowerCase()).toBe('article');
		expect(located.payload.titleRoot).toBeNull();
		expect(located.payload.relatedRoots).toEqual([]);
		expect(located.payload.confidence).toBe(1);
		expect(located.payload.evidence).toEqual([]);
	});

	test('run wraps the locate sequence in the findMainContent profile step', () => {
		const doc = parseDocument('<!doctype html><html><body><article><p>content</p></article></body></html>', SOURCE_URL);
		const steps: string[] = [];
		const find = createCanonicalFindStage(makeHost());
		find.run(
			makeInput(doc, {
				profileStep: <T,>(name: string, fn: () => T): T => {
					steps.push(name);
					return fn();
				}
			})
		);
		expect(steps).toEqual(['findMainContent']);
	});

	test('contentSelector and scored-fallback legs are preserved', () => {
		const find = createCanonicalFindStage(makeHost());
		const selectorDoc = parseDocument(`<!doctype html><html><body>
			<nav>link link link link link</nav>
			<article><p>${'Deterministic article body sentence. '.repeat(40)}</p></article>
		</body></html>`, SOURCE_URL);
		expect(
			find.run(makeInput(selectorDoc, { options: { contentSelector: 'article' } }))
				.payload.root?.tagName.toLowerCase()
		).toBe('article');

		const fallbackDoc = parseDocument(`<!doctype html><html><body>
			<article><p>${'Deterministic article body sentence. '.repeat(60)}</p></article>
		</body></html>`, SOURCE_URL);
		expect(
			find.run(makeInput(fallbackDoc, { options: { contentSelector: '.does-not-exist' } }))
				.payload.root?.tagName.toLowerCase()
		).toBe('article');
	});

	test('schema.org text refinement is preserved', () => {
		const body = 'Schema-refined article body opening used for matching. ';
		const schemaText = `${body.repeat(10)}\n\nSecond paragraph follows the opening here.`;
		const doc = parseDocument(`<!doctype html><html><body>
			<p>${body.repeat(10)}</p><p>Second paragraph follows the opening here.</p>
		</body></html>`, SOURCE_URL);
		const find = createCanonicalFindStage(makeHost());
		const located = find.run(makeInput(doc, { schemaOrgData: [{ articleBody: schemaText }] }));
		// The scored locate fell back to <body>; the schema.org refinement
		// must replace it with the smallest matching element.
		expect(located.payload.root?.tagName.toLowerCase()).not.toBe('body');
		expect(located.payload.confidence).toBe(1);
	});

	test('null root: nothing located keeps confidence 0 and the source envelope', () => {
		// A stub clone with no element tree: no candidate can score, so the
		// locate sequence returns null (fail-closed, no guessed body root).
		// Deterministic across linkedom and jsdom (jsdom always synthesizes
		// a <body>, so a parsed document can never lock this leg).
		const doc = stubDocument((): null => null);
		const find = createCanonicalFindStage(makeHost());
		const located = find.run(makeInput(doc));
		expect(located.payload.root).toBeNull();
		expect(located.payload.confidence).toBe(0);
		expect(located.source).toEqual({ id: SOURCE_URL, kind: 'explicit' });
	});

	test('skip locates nothing with the find-skipped evidence', () => {
		const doc = parseDocument('<!doctype html><html><body></body></html>', SOURCE_URL);
		const find = createCanonicalFindStage(makeHost());
		const skipped = find.skip(makeInput(doc));
		expect(Object.isFrozen(skipped)).toBe(true);
		expect(skipped.stage).toBe('find');
		expect(skipped.payload.root).toBeNull();
		expect(skipped.payload.confidence).toBe(0);
		expect(skipped.payload.evidence).toEqual(['find-skipped']);
		expect(skipped.source).toEqual({ id: SOURCE_URL, kind: 'explicit' });
	});

	test('errors: locate failures propagate unchanged (fail-closed, no fallback root)', () => {
		// linkedom does not throw on invalid selectors, so the propagation is
		// locked through a clone whose querySelector port itself throws.
		const doc = stubDocument((): never => {
			throw new Error('locate boom');
		});
		const find = createCanonicalFindStage(makeHost());
		expect(() =>
			find.run(makeInput(doc, { options: { contentSelector: '.anything' } }))
		).toThrow('locate boom');
	});

	test('the pipeline attempt input satisfies the stage-native input view', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', SOURCE_URL);
		const host: StageHost = {
			debug: false,
			doc,
			sourceDoc: doc,
			context: { source: { url: SOURCE_URL, urlSource: 'explicit' } } as StageHost['context'],
			options: {}
		};
		const input = {
			clone: doc,
			options: { url: SOURCE_URL },
			schemaOrgData: undefined,
			profileStep: <T,>(_name: string, fn: () => T): T => fn(),
			profile: {},
			log: () => {}
		} as PipelineAttemptInput;
		void host;
		// RFC-6201 Store C: every port (find, recover, filter, normalize,
		// export) moved to the canonical stage modules; the ports factory
		// wires nothing anymore.
		const find = createCanonicalFindStage(makeHost());
		expect(() => find.run(input)).not.toThrow();
	});
});
