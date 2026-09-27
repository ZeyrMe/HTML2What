import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { locateMainContentElement } from '../../src/stages/find/locate-content';
import { createCanonicalFindStage } from '../../src/stages/find/canonical-stage';
import type { PipelineAttemptInput } from '../../src/stages/ports';

/**
 * RFC-6201 Story C increment — find-stage locate-content boundary contract.
 *
 * The main-content locate sequence that ran inline in the find stage
 * adapter (contentSelector query, scored fallback, `data-defuddle`
 * expansion, schema.org articleBody/text refinement) moved verbatim into
 * the find-stage module `src/stages/find/locate-content.ts`. These tests
 * lock the fail-closed contract of the migrated boundary:
 *
 * - behavior is unchanged for each leg of the sequence;
 * - the canonical find stage contract (src/stages/find/canonical-stage.ts)
 *   wires the canonical `LocatedContent` envelope; the compat-style
 *   adapter factory (`createStagePorts`) no longer provides a find port;
 * - the locate-content module depends only on sibling find-stage modules.
 */

const URL = 'https://example.com/find-locate-content';

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

describe('RFC-6201 find-stage locate-content boundary', () => {
	test('the locate-content pass is importable from the find stage boundary', () => {
		expect(typeof locateMainContentElement).toBe('function');
	});

	test('honors an explicit contentSelector hit', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<nav>link link link link link</nav>
			<article><p>${'Deterministic article body sentence. '.repeat(40)}</p></article>
		</body></html>`, URL);
		const found = locateMainContentElement({
			clone: doc,
			contentSelector: 'article',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(found?.tagName.toLowerCase()).toBe('article');
	});

	test('falls back to the scored locate when the selector misses', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article><p>${'Deterministic article body sentence. '.repeat(60)}</p></article>
		</body></html>`, URL);
		const found = locateMainContentElement({
			clone: doc,
			contentSelector: '.does-not-exist',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(found?.tagName.toLowerCase()).toBe('article');
	});

	test('expands to the data-defuddle ancestor container', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<div data-defuddle="post"><article><p>${'Deterministic article body sentence. '.repeat(60)}</p></article></div>
		</body></html>`, URL);
		const found = locateMainContentElement({
			clone: doc,
			contentSelector: 'article',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(found?.getAttribute('data-defuddle')).toBe('post');
	});

	test('refines a body-only hit through schema.org text', () => {
		const body = 'Schema-refined article body opening used for matching. ';
		const schemaText = `${body.repeat(10)}\n\nSecond paragraph follows the opening here.`;
		const doc = parseDocument(`<!doctype html><html><body>
			<p>${body.repeat(10)}</p><p>Second paragraph follows the opening here.</p>
		</body></html>`, URL);
		const found = locateMainContentElement({
			clone: doc,
			contentSelector: undefined,
			schemaOrgData: [{ articleBody: schemaText }],
			debug: false,
			log: () => {}
		});
		// The scored locate falls back to <body>; the schema.org text
		// refinement must replace it with the smallest matching element.
		expect(found?.tagName.toLowerCase()).not.toBe('body');
	});

	test('the find stage adapter emits the canonical LocatedContent envelope', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article><p>${'Deterministic article body sentence. '.repeat(60)}</p></article>
		</body></html>`, URL);
		const logs: unknown[][] = [];
		const profileStep = <T,>(_name: string, fn: () => T): T => fn();
		const input = {
			clone: doc,
			options: {},
			schemaOrgData: undefined,
			profileStep,
			profile: {},
			log: (...args: unknown[]) => {
				logs.push(args);
			}
		} as PipelineAttemptInput;
		const find = createCanonicalFindStage({
			debug: false,
			source: { id: URL, kind: 'explicit' }
		});
		const located = find.run(input);
		expect(Object.isFrozen(located)).toBe(true);
		expect(located.stage).toBe('find');
		expect(located.source).toEqual({ id: URL, kind: 'explicit' });
		expect(located.payload.root?.tagName.toLowerCase()).toBe('article');
		expect(located.payload.confidence).toBe(1);
		// Skipped find locates nothing (fail-closed fallback path).
		const skipped = find.skip(input);
		expect(skipped.payload.root).toBeNull();
		expect(skipped.payload.confidence).toBe(0);
		expect(skipped.payload.evidence).toEqual(['find-skipped']);
	});

	test('ports.ts no longer wires the find stage at all', () => {
		const portsSource = src('../../src/stages/ports.ts');
		expect(portsSource).not.toContain("closest('[data-defuddle]')");
		expect(portsSource).not.toContain('findElementBySchemaText');
		expect(portsSource).not.toContain('getSchemaText');
		expect(portsSource).not.toContain('locateMainContentElement');
		expect(portsSource).not.toContain('createLocatedContent');
		expect(portsSource).not.toMatch(/['"`]recover['"`]\s*:/);
		expect(portsSource).not.toContain('runRecoverPipeline');
		expect(portsSource).toContain('return {};');
		// The canonical find stage owns the locate wiring.
		const stageSource = src('../../src/stages/find/canonical-stage.ts');
		expect(stageSource).toContain('locateMainContentElement');
		expect(stageSource).toContain('createLocatedContent');
	});

	test('locate-content is owned by the find stage with inward-only dependencies', () => {
		const moduleSource = src('../../src/stages/find/locate-content.ts');
		expect(moduleSource).toContain('closestDataDefuddle');
		expect(moduleSource).not.toContain('.closest(');
		expect(moduleSource).toContain('findElementBySchemaText');
		expect(moduleSource).toContain('getSchemaText');
		expect(moduleSource).not.toMatch(/from '\.\.\/\.\./);
	});

	test('the data-defuddle expansion is self-inclusive, nearest-ancestor, and fail-closed', () => {
		// Self-inclusive: the selected element itself carries data-defuddle.
		const selfDoc = parseDocument(`<!doctype html><html><body>
			<div data-defuddle="post"><p>short</p></div>
		</body></html>`, URL);
		const selfFound = locateMainContentElement({
			clone: selfDoc,
			contentSelector: '[data-defuddle="post"]',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(selfFound?.getAttribute('data-defuddle')).toBe('post');

		// Nearest ancestor wins when containers nest.
		const nestedDoc = parseDocument(`<!doctype html><html><body>
			<div data-defuddle="outer"><div data-defuddle="inner"><article><p>${'Deterministic article body sentence. '.repeat(40)}</p></article></div></div>
		</body></html>`, URL);
		const nestedFound = locateMainContentElement({
			clone: nestedDoc,
			contentSelector: 'article',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(nestedFound?.getAttribute('data-defuddle')).toBe('inner');

		// No data-defuddle anywhere: the hit is returned unchanged (fail-closed).
		const plainDoc = parseDocument(`<!doctype html><html><body>
			<article><p>${'Deterministic article body sentence. '.repeat(40)}</p></article>
		</body></html>`, URL);
		const plainFound = locateMainContentElement({
			clone: plainDoc,
			contentSelector: 'article',
			schemaOrgData: undefined,
			debug: false,
			log: () => {}
		});
		expect(plainFound?.tagName.toLowerCase()).toBe('article');
	});
});
