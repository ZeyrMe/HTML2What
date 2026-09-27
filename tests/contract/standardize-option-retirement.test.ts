/**
 * RFC-6201 Story B/C/D increment — retirement of the `standardize`
 * compatibility option gate.
 *
 * The hard fork no longer exposes a toggle for HTML standardization: the
 * canonical recover/normalize paths execute unconditionally, `ExtractionOptions`
 * and `CanonicalStageOptions` no longer declare the field, and no production
 * port reads it. These tests fail closed against any reintroduction
 * (including compatibility aliases).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { prepareExtractionRuntime } from '../../src/application/runtime';
import { runCanonicalAttemptOnRuntime } from '../../src/application/runtime-hosts';
import type { ExtractionOptions } from '../../src/types';

const SRC_ROOT = join(__dirname, '../../src');

function listProductionFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			out.push(...listProductionFiles(full));
		} else if (/\.(ts|js)$/.test(entry)) {
			out.push(full);
		}
	}
	return out;
}

describe('RFC-6201 — standardize option gate retirement', () => {
	test('fail-closed: ExtractionOptions no longer declares standardize', () => {
		const source = readFileSync(join(SRC_ROOT, 'types.ts'), 'utf8');
		expect(source).not.toMatch(/\bstandardize\s*\??:/);
		expect(source).not.toContain("'standardize'");
		expect(source).not.toContain('"standardize"');
	});

	test('fail-closed: CanonicalStageOptions closed set excludes standardize', () => {
		const source = readFileSync(join(SRC_ROOT, 'stages/canonical-input.ts'), 'utf8');
		expect(source).not.toMatch(/\bstandardize\s*\??:/);
		expect(source).not.toContain("'standardize'");
		expect(source).not.toContain('"standardize"');
	});

	test('fail-closed: no production source reads the standardize option', () => {
		for (const file of listProductionFiles(SRC_ROOT)) {
			const source = readFileSync(file, 'utf8');
			// No conditional reads of the retired option anywhere in src.
			expect(source, file).not.toMatch(/options\s*\.\s*standardize\b/);
			// No options object literal keyed by the retired option (defaults,
			// aliases, projections).
			expect(source, file).not.toMatch(/[{,]\s*standardize\s*:/);
			// No type-level redeclaration under another guise.
			expect(source, file).not.toMatch(/\bstandardize\?\s*:\s*boolean/);
		}
	});

	test('fail-closed: pipeline defaults no longer seed standardize: true', () => {
		for (const module of ['application/runtime.ts', 'application/runtime-hosts.ts']) {
			const source = readFileSync(join(SRC_ROOT, module), 'utf8');
			expect(source).not.toContain('standardize: true');
		}
	});

	test('behavior: canonical recover/normalize standardizes footnotes with empty options', () => {
		// Passing no options at all (previously the default merge produced
		// `standardize: true`) must still run the footnote standardization
		// pass — the gate is gone, not defaulted.
		const html = `<!doctype html><html><head><title>Footnote gate</title></head><body>
			<article><h1>Footnote gate</h1>
			<p>Body with a footnote reference.<sup><a href="#fn1" id="ref1">1</a></sup></p>
			<section class="footnotes"><ol><li id="fn1"><p>First footnote.</p></li></ol></section>
			</article></body></html>`;
		const options: ExtractionOptions = { url: 'https://example.test/fn', disableAsyncSources: true };
		const runtime = prepareExtractionRuntime(parseDocument(html, 'https://example.test/fn'), options);
		const canonical = runCanonicalAttemptOnRuntime(runtime);
		// The footnote section is adopted into the canonical output; the
		// standardization passes now run unconditionally.
		expect(canonical.contentHtml).toContain('First footnote.');
	});
});
