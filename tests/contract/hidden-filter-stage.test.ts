import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { removeHiddenElements } from '../../src/stages/filter/hidden';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — hidden-element removal ownership.
 *
 * The legacy hidden-element removal algorithm moved verbatim from
 * `src/removals/hidden.ts` (zero remaining consumers) into the filter-stage
 * module `src/stages/filter/hidden.ts`. The filter port keeps only canonical
 * input wiring: same `removeHiddenElements` profile step key, same
 * `input.options.removeHiddenElements` gate, same ordering and diagnostics.
 */

describe('RFC-6201 filter-stage hidden-element removal ownership', () => {
	test('legacy removals module is deleted and the port imports the stage module', () => {
		expect(existsSync(join(srcRoot, 'removals/hidden.ts'))).toBe(false);
		const ports = readFileSync(join(srcRoot, 'stages/ports.ts'), 'utf8');
		const pipeline = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(ports).not.toContain('removals/hidden');
		expect(ports).toContain("from './filter/pipeline'");
		expect(pipeline).toContain("from './hidden'");
		expect(pipeline).toContain("'removeHiddenElements'");
		expect(pipeline).toContain('input.options.removeHiddenElements');
	});

	test('removes inline display:none / visibility:hidden / opacity:0 elements', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<p style="display:none">gone</p>
			<p style="visibility:hidden">gone2</p>
			<p style="opacity:0">gone3</p>
			<p style="color:red">kept</p>
		</main></body></html>`);
		removeHiddenElements(doc, false);
		const texts = [...doc.querySelectorAll('p')].map((p) => p.textContent);
		expect(texts).toEqual(['kept']);
	});

	test('removes Tailwind hidden utility classes including variant prefixes', () => {
		const doc = parseDocument(`<!doctype html><html><body><main>
			<div class="hidden">a</div>
			<div class="sm:invisible">b</div>
			<div class="group-[.state]:hidden">c</div>
			<div class="md:block">d</div>
		</main></body></html>`);
		removeHiddenElements(doc, false);
		const classes = [...doc.querySelectorAll('div')].map((d) => d.getAttribute('class'));
		expect(classes).toEqual(['group-[.state]:hidden', 'md:block']);
	});

	test('responsive-show classes win over hidden tokens', () => {
		const doc = parseDocument(
			'<main><div class="hidden md:block">content</div></main>'
		);
		removeHiddenElements(doc, false);
		expect(doc.querySelector('div')!.textContent).toBe('content');
	});

	test('math subtrees are preserved even when styled hidden', () => {
		const doc = parseDocument(
			'<main><span style="display:none"><math><mi>x</mi></math></span><p>body</p></main>'
		);
		removeHiddenElements(doc, false);
		expect(doc.querySelector('math')).not.toBeNull();
		expect(doc.querySelectorAll('p').length).toBe(1);
	});

	test('diagnostics sink records step and reason for removed elements', () => {
		const doc = parseDocument(
			'<main><p style="display:none" class="promo">hidden promo</p><p>kept</p></main>'
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeHiddenElements(doc, false, sink);
		const events = sink.snapshot();
		expect(events.length).toBe(1);
		expect(events[0]!.step).toBe('removeHiddenElements');
		expect(events[0]!.reason).toBe('display:none');
	});

	test('disabled sink stays inert and removal still happens', () => {
		const doc = parseDocument('<main><p style="display:none">x</p><p>y</p></main>');
		const sink = createRemovalDiagnosticsSink(false);
		removeHiddenElements(doc, false, sink);
		expect(sink.snapshot().length).toBe(0);
		expect(doc.querySelectorAll('p').length).toBe(1);
	});
});
