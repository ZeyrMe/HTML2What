import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { sanitizeStageContent } from '../../src/stages/export/sanitize-content';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const modulePath = `${repoRoot}/src/stages/export/sanitize-content.ts`;
const sharedSanitizerPath = `${repoRoot}/src/dom/strip-unsafe-elements.ts`;

/**
 * RFC-6201 Story C increment — export-stage sanitize/serialize boundary.
 *
 * The final-output sanitization and serialization gate that ran inline in
 * the export stage adapter (dangerous element/attribute stripping plus the
 * never-serialize-an-unsafe-root gate) moved verbatim into the export-stage
 * module `src/stages/export/sanitize-content.ts`. These tests lock the
 * fail-closed contract of the migrated boundary:
 *
 * - behavior is unchanged for each leg of the sequence;
 * - the stage adapter (ports.ts) wires the canonical export contract and no
 *   longer contains the inline legacy DOM sequence;
 * - the sanitize-content module depends only on the shared DOM-facing
 *   sanitization traversal and never on session/orchestrator/application
 *   code.
 */

function root(html: string): HTMLElement {
	const doc = parseDocument(`<html><body>${html}</body></html>`);
	return doc.body.firstElementChild as HTMLElement;
}

function listSourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = `${dir}/${entry.name}`;
		if (entry.isDirectory()) out.push(...listSourceFiles(full));
		else if (/\.ts$/.test(entry.name)) out.push(full);
	}
	return out;
}

describe('RFC-6201 export-stage sanitize/serialize boundary', () => {
	test('behavior: a safe root serializes with dangerous descendants removed', () => {
		const el = root(
			'<div><p>keep</p><script>bad()</script><style>a{}</style>' +
			'<template><i>t</i></template><object></object><embed>' +
			'<a href="javascript:alert(1)">js</a><a href="https://ok.example/a">ok</a></div>'
		);
		const html = sanitizeStageContent(el);
		expect(html).toContain('<p>keep</p>');
		expect(html).toContain('https://ok.example/a');
		expect(html).not.toMatch(/<(script|style|noscript|template|object|embed)\b/i);
		expect(html).not.toContain('javascript:');
	});

	test('behavior: math scripts survive inside a serialized safe root', () => {
		const el = root('<div><script type="math/tex">x^2</script></div>');
		const html = sanitizeStageContent(el);
		expect(html).toContain('math/tex');
	});

	test('fail-closed: an unsafe root is never serialized, even after neutralization', () => {
		const el = root('<template id="tpl" class="x"><span>inner</span></template>');
		expect(sanitizeStageContent(el)).toBe('');
		// The root was still neutralized (mutation-XSS guard preserved).
		expect(el.attributes.length).toBe(0);
		expect(el.childNodes.length).toBe(0);
	});

	test('fail-closed: every unsafe-root tag yields the empty serialization', () => {
		for (const tag of ['script', 'style', 'noscript', 'frame', 'object', 'embed', 'applet']) {
			const el = root(`<${tag}>x</${tag}>`);
			expect(sanitizeStageContent(el), tag).toBe('');
		}
	});

	test('ownership: the algorithm lives in the export-stage module only', () => {
		expect(existsSync(modulePath)).toBe(true);
		const source = readFileSync(modulePath, 'utf8');
		expect(source).toContain('export function sanitizeStageContent');
		expect(source).toContain('Never serialize an unsafe root');
		// The shared DOM-facing traversal remains the single sanitization
		// implementation; the export module does not duplicate it.
		expect(existsSync(sharedSanitizerPath)).toBe(true);
		expect(source).not.toMatch(/querySelectorAll/);
	});

	test('fail-closed: the canonical export stage wires the gate instead of inlining it', () => {
		const portsSource = readFileSync(portsPath, 'utf8');
		const canonicalStagePath = `${repoRoot}/src/stages/export/canonical-stage.ts`;
		const canonicalStageSource = readFileSync(canonicalStagePath, 'utf8');
		// RFC-6201 Store C: the sanitize call lives in the export-stage
		// helper, wired by the canonical export stage (no longer by the
		// compat adapter factory in ports.ts).
		expect(portsSource).not.toContain("from './export/stage'");
		expect(canonicalStageSource).toContain("from './stage'");
		for (const source of [portsSource, canonicalStageSource]) {
			expect(source).not.toContain("from './export/sanitize-content'");
			expect(source).not.toContain('sanitizeStageContent');
			expect(source).not.toContain('stripUnsafeElements');
			expect(source).not.toMatch(/unsafeContentRoot/);
		}
	});

	test('fail-closed: the sanitize-content module depends only inward', () => {
		const source = readFileSync(modulePath, 'utf8');
		const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(match => match[1]);
		expect(specifiers.length).toBeGreaterThan(0);
		for (const specifier of specifiers as string[]) {
			expect(
				specifier === '../../dom/strip-unsafe-elements',
				`outward import ${specifier}`
			).toBe(true);
		}
	});

	test('fail-closed: production stages other than the export module do not inline the serialize gate', () => {
		const stagesRoot = `${repoRoot}/src/stages`;
		for (const file of listSourceFiles(stagesRoot)) {
			if (file === portsPath || file === modulePath) continue;
			const text = readFileSync(file, 'utf8');
			expect(text, file).not.toContain('unsafeContentRoot');
		}
	});
});
