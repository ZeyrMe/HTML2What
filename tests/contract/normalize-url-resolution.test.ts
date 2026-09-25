import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { join } from 'node:path';
import type { StageHost } from '../../src/stages/ports';
import { resolveRelativeUrls } from '../../src/stages/normalize/urls';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const stagePath = `${repoRoot}/src/stages/normalize/stage.ts`;
const sessionPath = `${repoRoot}/src/application/extraction-session.ts`;

/**
 * RFC-6201 normalize URL resolution family contract.
 *
 * `resolveRelativeUrls` moved verbatim from ExtractionSession into
 * src/stages/normalize/urls.ts as an explicitly injected function
 * `(element, doc, effectiveUrl)`. These tests lock the fail-closed contract:
 * base href handling, href/src/poster/srcset rewrites (including comma URLs
 * in srcset), fragment-only hrefs staying relative, escaped quoted URLs,
 * invalid-URL fallback, no-URL no-op, and the stage wiring owning the call
 * instead of StageHost.
 */

// Compile-time lock: StageHost no longer carries a resolveRelativeUrls capability.
type HasResolveRelativeUrls = 'resolveRelativeUrls' extends keyof StageHost ? true : never;
const _noHostCapability: HasResolveRelativeUrls = undefined as never;
void _noHostCapability;

function body(html: string, url = 'https://example.com/page'): Element {
	const doc = parseDocument(`<!doctype html><html><body>${html}</body></html>`, url);
	return doc.body;
}

describe('RFC-6201 normalize URL resolution family', () => {
	test('resolves href, src, poster against the effective URL', () => {
		const el = body(
			'<div><a href="/docs/x">x</a><img src="img.png"><video poster="cover.jpg"></video></div>'
		);
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		expect(el.querySelector('a')!.getAttribute('href')).toBe('https://example.com/docs/x');
		expect(el.querySelector('img')!.getAttribute('src')).toBe('https://example.com/img.png');
		expect(el.querySelector('video')!.getAttribute('poster')).toBe('https://example.com/cover.jpg');
	});

	test('document <base href> overrides the effective URL as resolution base', () => {
		const doc = parseDocument(
			'<!doctype html><html><head><base href="https://cdn.example.com/assets/"></head>' +
				'<body><a href="file.html">f</a><img src="pic.png"></body></html>',
			'https://example.com/page'
		);
		resolveRelativeUrls(doc.body, doc, 'https://example.com/page');
		expect(doc.querySelector('a')!.getAttribute('href')).toBe('https://cdn.example.com/assets/file.html');
		expect(doc.querySelector('img')!.getAttribute('src')).toBe('https://cdn.example.com/assets/pic.png');
	});

	test('fragment-only hrefs stay relative', () => {
		const el = body('<a href="#section">s</a>');
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		expect(el.querySelector('a')!.getAttribute('href')).toBe('#section');
	});

	test('strips escaped quotes before resolving', () => {
		const el = body(`<a href='\\"mailto:user@example.com\\"'>m</a>`);
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		expect(el.querySelector('a')!.getAttribute('href')).toBe('mailto:user@example.com');
	});

	test('srcset descriptor parsing preserves URLs containing commas', () => {
		const el = body(
			'<img srcset="https://cdn.example.com/a.jpg,w_100 1x, b.jpg,w_100 2x">'
		);
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		const srcset = el.querySelector('img')!.getAttribute('srcset')!;
		expect(srcset).toContain('https://cdn.example.com/a.jpg,w_100 1x');
		expect(srcset).toContain('https://example.com/b.jpg,w_100 2x');
	});

	test('srcset fallback comma split applies to descriptor-less srcsets', () => {
		const el = body('<img srcset="a.png, b.png">');
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		const srcset = el.querySelector('img')!.getAttribute('srcset')!;
		expect(srcset).toBe('https://example.com/a.png, https://example.com/b.png');
	});

	test('invalid URLs fall back to the trimmed value', () => {
		const el = body('<a href=" //[ ">bad</a>');
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		const href = el.querySelector('a')!.getAttribute('href');
		expect(href).not.toContain('https://example.com');
		expect(href).toBe('//[');
	});

	test('no effective URL and no doc.URL is a no-op', () => {
		const doc = parseDocument('<!doctype html><html><body><a href="rel.html">r</a></body></html>');
		const el = doc.body;
		resolveRelativeUrls(el, doc, null);
		expect(el.querySelector('a')!.getAttribute('href')).toBe('rel.html');
	});

	test('fail-closed: the normalize stage wires the urls module, not StageHost or the port', () => {
		const ports = readFileSync(portsPath, 'utf8');
		expect(ports).not.toContain("from './normalize/urls'");
		expect(ports).not.toContain('host.resolveRelativeUrls');
		expect(ports).not.toMatch(/resolveRelativeUrls\(element: Element\): void/);
		const stage = readFileSync(stagePath, 'utf8');
		expect(stage).toContain("from './urls'");
		expect(stage).toContain('resolveRelativeUrls(contentElement, input.host.doc, input.host.effectiveUrl)');
	});

	test('fail-closed: the extraction session no longer defines a resolveRelativeUrls method', () => {
		const session = readFileSync(sessionPath, 'utf8');
		expect(session).not.toMatch(/^\tresolveRelativeUrls\(/m);
		expect(session).not.toContain('this.resolveRelativeUrls(');
		expect(session).not.toContain("from '../stages/normalize/urls'");
		// URL resolution for extractor output now lives in the normalize-stage
		// extractor-output module, injected with the effective URL explicitly.
		const extractorOutput = readFileSync(
			join(repoRoot, 'src/stages/normalize/extractor-output.ts'),
			'utf8'
		);
		expect(extractorOutput).toContain("from './urls'");
		expect(extractorOutput).toContain('resolveRelativeUrls(container, doc, effectiveUrl || doc.URL)');
	});
});
