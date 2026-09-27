import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { join } from 'node:path';
import type { StageHost } from '../../src/stages/canonical-input';
import { resolveRelativeUrls } from '../../src/stages/normalize/urls';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const stagePath = `${repoRoot}/src/stages/normalize/stage.ts`;
const sessionPath = `${repoRoot}/src/application/extraction-session.ts`;
const urlsPath = `${repoRoot}/src/stages/normalize/urls.ts`;

/**
 * RFC-6201 normalize URL resolution family contract.
 *
 * `resolveRelativeUrls` in src/stages/normalize/urls.ts is an explicitly
 * injected function `(element, doc, effectiveUrl)`. These tests lock the
 * fail-closed contract:
 * base href handling, href/src/poster/srcset rewrites (including comma URLs
 * in srcset), fragment-only hrefs staying relative, escaped quoted URLs,
 * invalid-URL fallback, no-URL no-op, and the stage wiring owning the call
 * instead of StageHost.
 *
 * The rewrite set and the `<base href>` lookup are collected by a
 * stage-owned explicit element traversal (root-scoped for the subtree,
 * document-wide pre-order walk for `base`), never selector scans.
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
		expect(existsSync(portsPath)).toBe(false);
		const contracts = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contracts).not.toContain("from './normalize/urls'");
		expect(contracts).not.toContain('host.resolveRelativeUrls');
		expect(contracts).not.toMatch(/resolveRelativeUrls\(element: Element\): void/);
		const stage = readFileSync(stagePath, 'utf8');
		expect(stage).toContain("from './urls'");
		expect(stage).toContain('resolveRelativeUrls(contentElement, input.host.doc, input.host.effectiveUrl)');
	});

	test('fail-closed: URL collection uses an explicit local walk, not selector scans', () => {
		const source = readFileSync(urlsPath, 'utf8');
		expect(source).not.toContain('querySelectorAll');
		expect(source).not.toContain("querySelector('base[href]')");
		expect(source).toMatch(/const\s+walk|function\s+walk/);
		expect(source).toContain('.children');
	});

	test('local walk is root-scoped: the injected root element itself is not rewritten', () => {
		const doc = parseDocument(
			'<!doctype html><html><body><div href="rel.html" src="rel.png" poster="p.jpg"></div></body></html>',
			'https://example.com/page'
		);
		// The root div carries url-bearing attributes itself; only descendants
		// are rewritten, so they stay intact.
		const root = doc.querySelector('div')!;
		resolveRelativeUrls(root, doc, 'https://example.com/page');
		expect(root.getAttribute('href')).toBe('rel.html');
		expect(root.getAttribute('src')).toBe('rel.png');
		expect(root.getAttribute('poster')).toBe('p.jpg');
	});

	test('local walk reaches nested descendants in document order, all four families on one element', () => {
		const el = body(
			'<section><a href="a.html"><img src="i.png" srcset="s.png 1x, t.png 2x"></a>' +
			'<video poster="v.jpg"><source src="so.mp4"></video></section>'
		);
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		expect(el.querySelector('a')!.getAttribute('href')).toBe('https://example.com/a.html');
		const img = el.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('https://example.com/i.png');
		expect(img.getAttribute('srcset')).toBe(
			'https://example.com/s.png 1x, https://example.com/t.png 2x'
		);
		expect(el.querySelector('video')!.getAttribute('poster')).toBe('https://example.com/v.jpg');
		expect(el.querySelector('source')!.getAttribute('src')).toBe('https://example.com/so.mp4');
	});

	test('invalid <base href> falls back to the effective URL', () => {
		const doc = parseDocument(
			'<!doctype html><html><head><base href="http://[invalid"></head>' +
				'<body><a href="x.html">x</a></body></html>',
			'https://example.com/page'
		);
		resolveRelativeUrls(doc.body, doc, 'https://example.com/page');
		expect(doc.querySelector('a')!.getAttribute('href')).toBe('https://example.com/x.html');
	});

	test('absolute URLs and empty attributes are left unchanged', () => {
		const el = body(
			'<a href="https://other.example.org/a">a</a><img src="" srcset=""><a href="">e</a>'
		);
		resolveRelativeUrls(el, el.ownerDocument!, 'https://example.com/page');
		expect(el.querySelectorAll('a')[0]!.getAttribute('href')).toBe('https://other.example.org/a');
		expect(el.querySelector('img')!.getAttribute('src')).toBe('');
		expect(el.querySelector('img')!.getAttribute('srcset')).toBe('');
		expect(el.querySelectorAll('a')[1]!.getAttribute('href')).toBe('');
	});

	test('base href lookup is an explicit document walk: base outside the subtree still applies', () => {
		const doc = parseDocument(
			'<!doctype html><html><head><title>t</title><base href="/root/"></head>' +
			'<body><main><a href="x.html">x</a></main></body></html>',
			'https://example.com/page'
		);
		const main = doc.querySelector('main')!;
		resolveRelativeUrls(main, doc, 'https://example.com/page');
		expect(main.querySelector('a')!.getAttribute('href')).toBe('https://example.com/root/x.html');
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
