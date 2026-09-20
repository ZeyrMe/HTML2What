import { describe, expect, test } from 'vitest';
import { runFindStage } from '../../src/stages/find';
import { runRecoverStage } from '../../src/stages/recover';
import { runFilterStage } from '../../src/stages/filter';
import { runNormalizeStage } from '../../src/stages/normalize';
import { parseDocument } from '../helpers';

const HTML = `<!doctype html><html><body>
<main><article><h1>Stage facade article</h1><p>Body text.</p><aside>Remove me.</aside></article></main>
</body></html>`;

describe('RFC-2201 Story B stage facades', () => {
	test('wraps the existing stage operations without changing working-document ownership', () => {
		const working = parseDocument(HTML, 'https://example.com/stages');
		const source = Object.freeze({ id: 'document-1', kind: 'dom' });
		const originalRoot = working.querySelector('article');
		if (!originalRoot) throw new Error('fixture article missing');

		const located = runFindStage(working, source, document => {
			const root = document.querySelector('article');
			if (!root) throw new Error('article not found');
			return {
				root,
				titleRoot: root.querySelector('h1'),
				relatedRoots: Object.freeze([]),
				confidence: 1,
				evidence: Object.freeze(['article-selector'])
			};
		});

		const recovered = runRecoverStage(located, root => {
			root.setAttribute('data-recovered', 'true');
			return { root, changes: Object.freeze(['marked-recovered']) };
		});

		const filtered = runFilterStage(recovered, root => {
			const removable = root.querySelectorAll('aside');
			for (const element of removable) element.remove();
			return { root, removedCount: removable.length };
		});

		const normalized = runNormalizeStage(filtered, root => ({
			root,
			html: root.outerHTML
		}));

		expect(located.stage).toBe('find');
		expect(recovered.stage).toBe('recover');
		expect(filtered.stage).toBe('filter');
		expect(normalized.stage).toBe('normalize');
		expect(located.payload.root).toBe(originalRoot);
		expect(recovered.payload.root).toBe(originalRoot);
		expect(filtered.payload.root).toBe(originalRoot);
		expect(normalized.payload.root).toBe(originalRoot);
		expect(normalized.source).toBe(located.source);
		expect(normalized.payload.html).toContain('data-recovered="true"');
		expect(normalized.payload.html).not.toContain('<aside');
		expect(filtered.payload.removedCount).toBe(1);
	});

	test('accumulates diagnostics without mutating upstream envelopes', () => {
		const working = parseDocument(HTML, 'https://example.com/stages');
		const located = runFindStage(
			working,
			{ id: 'document-2', kind: 'dom' },
			document => {
				const root = document.querySelector('article');
				if (!root) throw new Error('article not found');
				return {
					root,
					titleRoot: null,
					relatedRoots: [],
					confidence: 0.5,
					evidence: []
				};
			},
			[{ code: 'find-fallback', message: 'Used article fallback' }]
		);
		const locatedDiagnostics = located.diagnostics;
		const recovered = runRecoverStage(
			located,
			root => ({ root, changes: [] }),
			[{ code: 'recover-noop', message: 'Nothing to recover' }]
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
});
