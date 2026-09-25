import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_REMOVAL_EVENTS } from '../../src/core/pipeline/removal-events';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

const removalsDirectory = join(__dirname, '../../src/removals');
const removalModules = [
	'scoring.ts'
] as const;

/** RFC-6201: hidden-element and selector removal moved to the filter stage. */
const stageRemovalModules = [
	join(__dirname, '../../src/stages/filter/hidden.ts'),
	join(__dirname, '../../src/stages/filter/selectors.ts'),
	join(__dirname, '../../src/stages/filter/content-patterns.ts')
] as const;

describe('RFC-2203 Story C debug privacy contract', () => {
	test('removal functions emit through a diagnostics port instead of a shared debug array', () => {
		for (const moduleName of removalModules) {
			const source = readFileSync(join(removalsDirectory, moduleName), 'utf8');
			expect(source).not.toMatch(/debugRemovals\.push\s*\(/);
		}
		for (const modulePath of stageRemovalModules) {
			const source = readFileSync(modulePath, 'utf8');
			expect(source).not.toMatch(/debugRemovals\.push\s*\(/);
		}
	});

	test('removal diagnostics contain bounded, credential-free summaries', () => {
		const source = readFileSync(join(removalsDirectory, 'scoring.ts'), 'utf8');
		expect(source).not.toMatch(/outerHTML/);
		expect(source).not.toMatch(/href\s*:/);
	});

	test('removal diagnostics enforce a finite event budget', () => {
		const doc = parseDocument(
			`<!doctype html><html><body>${Array.from({ length: MAX_REMOVAL_EVENTS + 25 }, (_, index) =>
				`<div data-removal="${index}">clutter ${index}</div>`
			).join('')}</body></html>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		for (const element of Array.from(doc.querySelectorAll('[data-removal]'))) {
			sink.record(element, { step: 'removeBySelector', reason: 'budget test' });
		}

		expect(sink.size()).toBe(MAX_REMOVAL_EVENTS);
		expect(sink.snapshot()).toHaveLength(MAX_REMOVAL_EVENTS);
	});
});
