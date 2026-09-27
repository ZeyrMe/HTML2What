import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
	createCanonicalRecoverStage,
	type CanonicalRecoverStageHost,
	type CanonicalRecoverStageInput
} from '../../src/stages/recover/canonical-stage';
import { createCanonicalFindStage } from '../../src/stages/find/canonical-stage';
import type { LocatedContent } from '../../src/core/pipeline/contracts';
import { createLocatedContent } from '../../src/core/pipeline/contracts';
import type { ResourceInput } from '../../src/profile/resources';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

/**
 * RFC-6201 Store C fifth narrow batch: the recover stage contract moved
 * from the compat-style adapter factory (`createStagePorts`) to the
 * explicit canonical stage runner/host contract
 * (src/stages/recover/canonical-stage.ts). These tests lock:
 *
 * - `createStagePorts` no longer provides a recover port at all;
 * - the canonical stage depends only inward (no application/session/ports/
 *   orchestrator imports);
 * - `run` executes the full recovery sequence under the frozen profile-step
 *   order and emits the ordered `changes` list, writing recovered primary
 *   media resources into the `mediaResourceBridge`;
 * - the host view is exactly `{ sourceUrl }` and the input view carries
 *   clone/metadata/profileStep/mediaResourceBridge by reference;
 * - a null root produces the null-root passthrough envelope; `skip` passes
 *   the located content through with `changes: []`;
 * - recovery errors propagate unchanged (no catching, no fallback root).
 */

const SOURCE_URL = 'https://example.test/recover-canonical-stage';

const metadata = {
	title: 'Article',
	description: '',
	author: '',
	published: '',
	site: '',
	language: '',
	image: ''
} as const;

function makeBridge(): { inputs: readonly ResourceInput[] } {
	return { inputs: [] };
}

function located(root: Element | null): LocatedContent<Element | null> {
	return createLocatedContent(
		{
			root,
			titleRoot: null,
			relatedRoots: [],
			confidence: root ? 1 : 0,
			evidence: []
		},
		{ id: SOURCE_URL, kind: 'explicit' }
	);
}

function makeStageInput(
	doc: Document,
	overrides: Partial<CanonicalRecoverStageInput> = {}
): CanonicalRecoverStageInput {
	return {
		clone: doc,
		metadata,
		profileStep: <T,>(_name: string, fn: () => T): T => fn(),
		mediaResourceBridge: makeBridge(),
		...overrides
	};
}

describe('RFC-6201 Store C — canonical recover stage contract', () => {
	test('fail-closed: createStagePorts no longer provides the recover port', () => {
		const portsSource = read('src/stages/ports.ts');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).not.toContain('createRecoveredContent');
		expect(portsSource).toContain('return {};');
		// The production execution helper wires the canonical recover stage.
		const executionSource = read('src/application/canonical-stage-execution.ts');
		expect(executionSource).toContain('createCanonicalRecoverStage');
		expect(executionSource).toContain('recover: recoverStage');
		expect(executionSource).not.toContain('import { createStagePorts }');
	});

	test('fail-closed: the canonical recover stage depends only inward', () => {
		const stageSource = read('src/stages/recover/canonical-stage.ts');
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/application\//);
		expect(stageSource).not.toContain('extraction-session');
		expect(stageSource).not.toMatch(/from '\.\.\/ports/);
		expect(stageSource).not.toMatch(/import[^']*stages\/ports/);
		expect(stageSource).not.toMatch(/from '\.\.\/\.\.\/core\/pipeline\/(orchestrator|runner)/);
		expect(stageSource).toContain('runRecoverPipeline');
		expect(stageSource).toContain('createRecoveredContent');
	});

	test('run emits the frozen RecoveredContent envelope with the frozen step order', () => {
		const doc = parseDocument(
			`<html><body><main><h1>Article</h1><p>Body text.</p><section class="footnotes"><ol><li id="fn1"><p>Footnote text.</p></li></ol></section></main></body></html>`,
			SOURCE_URL
		);
		const root = doc.querySelector('main')!;
		const steps: string[] = [];
		const recover = createCanonicalRecoverStage(
			{ sourceUrl: SOURCE_URL },
			makeStageInput(doc, {
				profileStep: <T,>(name: string, fn: () => T): T => {
					steps.push(name);
					return fn();
				}
			})
		);

		const recovered = recover.run(located(root));

		expect(Object.isFrozen(recovered)).toBe(true);
		expect(recovered.stage).toBe('recover');
		expect(recovered.payload.root).toBe(root);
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
	});

	test('run carries the media resource bridge and the host sourceUrl by reference', () => {
		const doc = parseDocument(
			'<html><body><main><h1>Article</h1><figure><img src="/media/a.png" data-src="/media/lazy.png"></figure><p>Body text.</p></main></body></html>',
			SOURCE_URL
		);
		const root = doc.querySelector('main')!;
		const bridge = makeBridge();
		const recover = createCanonicalRecoverStage(
			{ sourceUrl: SOURCE_URL },
			makeStageInput(doc, { mediaResourceBridge: bridge })
		);

		const recovered = recover.run(located(root));
		expect(recovered.payload.changes).toContain('media');
		// The bridge object is threaded through by reference; recovered lazy
		// media resources land in it (relative URLs resolved against the
		// host sourceUrl).
		expect(bridge.inputs.length).toBeGreaterThan(0);
		for (const input of bridge.inputs) {
			expect(String(input.url ?? '')).toContain('/media/');
		}
	});

	test('null root: run passes through untouched; skip keeps the located root and no changes', () => {
		const doc = parseDocument('<html><body><p>no selected root</p></body></html>', SOURCE_URL);
		const recover = createCanonicalRecoverStage(
			{ sourceUrl: SOURCE_URL },
			makeStageInput(doc)
		);

		const nullRoot = recover.run(located(null));
		expect(Object.isFrozen(nullRoot)).toBe(true);
		expect(nullRoot.stage).toBe('recover');
		expect(nullRoot.payload.root).toBeNull();
		expect(nullRoot.payload.changes).toEqual([]);

		const paragraph = doc.querySelector('p')!;
		const skipped = recover.skip(located(paragraph));
		expect(Object.isFrozen(skipped)).toBe(true);
		expect(skipped.payload.root).toBe(paragraph);
		expect(skipped.payload.changes).toEqual([]);
	});

	test('errors: recovery failures propagate unchanged (fail-closed, no fallback root)', () => {
		const doc = parseDocument('<html><body><main><p>Body.</p></main></body></html>', SOURCE_URL);
		const recover = createCanonicalRecoverStage(
			{ sourceUrl: SOURCE_URL },
			makeStageInput(doc, {
				profileStep: <T,>(): T => {
					throw new Error('recover boom');
				}
			})
		);
		expect(() => recover.run(located(doc.querySelector('main')!))).toThrow('recover boom');
	});

	test('integration: the canonical stage composes with find over a real document', () => {
		const doc = parseDocument(
			`<!doctype html><html><body><article><h1>Article</h1><p>${'Deterministic article body sentence. '.repeat(40)}</p><section class="footnotes"><ol><li id="fn1"><p>Footnote text.</p></li></ol></section></article></body></html>`,
			SOURCE_URL
		);
		const findInput = {
			clone: doc,
			options: { contentSelector: 'article' },
			schemaOrgData: undefined,
			profileStep: <T,>(_name: string, fn: () => T): T => fn(),
			profile: {} as Record<string, number>,
			log: () => {}
		};
		const find = createCanonicalFindStage({
			debug: false,
			source: { id: SOURCE_URL, kind: 'explicit' }
		});
		const recover = createCanonicalRecoverStage(
			{ sourceUrl: SOURCE_URL },
			makeStageInput(doc)
		);
		const recovered = recover.run(find.run(findInput));
		expect(recovered.payload.root?.tagName.toLowerCase()).toBe('article');
		expect(recovered.payload.changes).toContain('footnotes');
	});
});
