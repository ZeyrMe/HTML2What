import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	createFilteredContent,
	createLocatedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';
import { runNormalizePipeline } from '../../src/stages/normalize/stage';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

const HTML = `<!doctype html><html><body>
<main><article><h1>Stage facade article</h1><p>Body text.</p><aside>Remove me.</aside></article></main>
</body></html>`;

describe('RFC-2201 Story B stage facades', () => {
	test('wraps the existing stage operations without changing working-document ownership', () => {
		const working = parseDocument(HTML, 'https://example.com/stages');
		const source = Object.freeze({ id: 'document-1', kind: 'dom' });
		const originalRoot = working.querySelector('article');
		if (!originalRoot) throw new Error('fixture article missing');

		const located = createLocatedContent((() => {
			const root = working.querySelector('article');
			if (!root) throw new Error('article not found');
			return {
				root,
				titleRoot: root.querySelector('h1'),
				relatedRoots: Object.freeze([]),
				confidence: 1,
				evidence: Object.freeze(['article-selector'])
			};
		})(), source);

		const recovered = createRecoveredContent((() => {
			const root = located.payload.root;
			root.setAttribute('data-recovered', 'true');
			return { root, changes: Object.freeze(['marked-recovered']) };
		})(), located);

		const filtered = createFilteredContent((() => {
			const root = recovered.payload.root;
			const removable = root.querySelectorAll('aside');
			for (const element of removable) element.remove();
			return { root, removedCount: removable.length };
		})(), recovered);

		const normalized = runNormalizePipeline(filtered.payload.root, {
			metadata: { title: 'Stage facade article' },
			profileStep: <T,>(_name: string, fn: () => T): T => fn(),
			subProfile: undefined,
			mediaResourceBridge: { inputs: [] },
			coverImage: { current: '' },
			host: {
				sourceDoc: working,
				doc: working,
				debug: false,
				effectiveUrl: 'https://example.com/stages',
				sourceUrl: 'https://example.com/stages'
			}
		});

		expect(located.stage).toBe('find');
		expect(recovered.stage).toBe('recover');
		expect(filtered.stage).toBe('filter');
		expect(located.payload.root).toBe(originalRoot);
		expect(recovered.payload.root).toBe(originalRoot);
		expect(filtered.payload.root).toBe(originalRoot);
		expect(normalized.root).toBe(originalRoot);
		expect(normalized.html).toBe('');
		expect(normalized.root.outerHTML).toContain('<p>Body text.</p>');
		expect(normalized.root.outerHTML).not.toContain('<aside');
		expect(filtered.payload.removedCount).toBe(1);
	});

	test('accumulates diagnostics without mutating upstream envelopes', () => {
		const working = parseDocument(HTML, 'https://example.com/stages');
		const located = createLocatedContent(
			(() => {
				const root = working.querySelector('article');
				if (!root) throw new Error('article not found');
				return {
					root,
					titleRoot: null,
					relatedRoots: [],
					confidence: 0.5,
					evidence: []
				};
			})(),
			{ id: 'document-2', kind: 'dom' },
			[{ code: 'find-fallback', message: 'Used article fallback' }]
		);
		const locatedDiagnostics = located.diagnostics;
		const recovered = createRecoveredContent(
			{ root: located.payload.root, changes: [] },
			located,
			located.diagnostics.concat({ code: 'recover-noop', message: 'Nothing to recover' })
		);

		expect(located.diagnostics).toBe(locatedDiagnostics);
		expect(located.diagnostics).toHaveLength(1);
		expect(recovered.diagnostics).toHaveLength(2);
		expect(recovered.diagnostics.map(entry => entry.code)).toEqual([
			'find-fallback',
			'recover-noop'
		]);
		expect(Object.isFrozen(recovered.diagnostics)).toBe(true);
	});

	test('fail-closed: legacy stage facade modules are deleted', () => {
		expect(existsSync(join(srcRoot, 'stages/find/index.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'stages/recover/index.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'stages/filter/index.ts'))).toBe(false);
	});
});
