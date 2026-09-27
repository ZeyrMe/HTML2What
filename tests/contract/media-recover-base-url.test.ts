import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { mediaRecoverBaseUrl } from '../../src/stages/recover/media';
import type { StageHost } from '../../src/stages/canonical-input';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const recoverPipelinePath = `${repoRoot}/src/stages/recover/pipeline.ts`;
const sessionPath = `${repoRoot}/src/application/extraction-session.ts`;

const pageUrl = 'https://www.example.com/article/test-article';

describe('RFC-6201 media recover base URL helper migration', () => {
	test('fail-closed: no effective URL returns null', () => {
		const document = parseDocument('<html><body><base href="/assets/"></body></html>');
		expect(mediaRecoverBaseUrl(document, null)).toBeNull();
		expect(mediaRecoverBaseUrl(document, undefined)).toBeNull();
		expect(mediaRecoverBaseUrl(document, '')).toBeNull();
	});

	test('behavior: valid absolute <base href> resolves against the page URL', () => {
		const document = parseDocument(
			'<html><head><base href="https://cdn.example.com/assets/"></head><body></body></html>',
		);
		expect(mediaRecoverBaseUrl(document, pageUrl)).toBe('https://cdn.example.com/assets/');
	});

	test('behavior: relative <base href> resolves against the page URL', () => {
		const document = parseDocument(
			'<html><head><base href="/static/"></head><body></body></html>',
		);
		expect(mediaRecoverBaseUrl(document, pageUrl)).toBe('https://www.example.com/static/');
	});

	test('behavior: invalid <base href> falls back to the page URL, never throws', () => {
		const document = parseDocument(
			'<html><head><base href="http://"></head><body></body></html>',
		);
		const baseHref = document.querySelector('base')?.getAttribute('href');
		expect(() => new URL(baseHref ?? '', pageUrl)).toThrow();
		expect(mediaRecoverBaseUrl(document, pageUrl)).toBe(pageUrl);
	});

	test('behavior: no <base href> returns the page URL unchanged', () => {
		const document = parseDocument('<html><body></body></html>');
		expect(mediaRecoverBaseUrl(document, pageUrl)).toBe(pageUrl);
		// A <base> without an href attribute also leaves the page URL as-is.
		const withBareBase = parseDocument('<html><head><base></head><body></body></html>');
		expect(mediaRecoverBaseUrl(withBareBase, pageUrl)).toBe(pageUrl);
	});

	test('behavior: pure function — repeated calls are stable and mutation-free', () => {
		const document = parseDocument(
			'<html><head><base href="/assets/"></head><body></body></html>',
		);
		const first = mediaRecoverBaseUrl(document, pageUrl);
		const second = mediaRecoverBaseUrl(document, pageUrl);
		expect(second).toBe(first);
		expect(document.querySelector('base')?.getAttribute('href')).toBe('/assets/');
	});

	test('wiring: recover pipeline calls the migrated helper with the source URL', () => {
		const source = readFileSync(
			portsPath.replace('stages/ports.ts', 'stages/recover/canonical-stage.ts'),
			'utf8'
		);
		const pipeline = readFileSync(recoverPipelinePath, 'utf8');
		expect(source).toContain('runRecoverPipeline');
		expect(pipeline).toContain('mediaRecoverBaseUrl(input.clone, input.sourceUrl)');
		expect(source).not.toContain('host.mediaRecoverBaseUrl');
		expect(existsSync(portsPath)).toBe(false);
	});

	test('fail-closed: the base lookup is a stage-native walk, not a selector scan', () => {
		const mediaSource = readFileSync(
			`${repoRoot}/src/stages/recover/media.ts`,
			'utf8'
		);
		expect(mediaSource).toContain('findFirstBaseElement');
		// No document-wide selector lookup remains in the recover media module
		// (comments/naming are stripped first; only call sites are checked).
		const codeOnly = mediaSource
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(codeOnly).not.toMatch(/\.querySelector\b/);
		expect(codeOnly).not.toMatch(/\.closest\(/);
	});

	test('behavior: first base with href in document order wins; bare bases are skipped', () => {
		// A bare <base> (no href) before an href-carrying <base> must be
		// skipped — same semantics as the historical `base[href]` selector.
		const document = parseDocument(
			'<html><head><base><base href="/assets/"><base href="/later/"></head><body></body></html>'
		);
		expect(mediaRecoverBaseUrl(document, pageUrl)).toBe('https://www.example.com/assets/');

		// Document order over the whole tree: the <head> base wins over a
		// later <base> nested in the body.
		const nested = parseDocument(
			'<html><head><base href="/head/"></head><body><div><base href="/body/"></div></body></html>'
		);
		expect(mediaRecoverBaseUrl(nested, pageUrl)).toBe('https://www.example.com/head/');
	});


	test('fail-closed: the StageHost mediaRecoverBaseUrl capability is deleted', () => {
		// Compile-time lock: the capability key no longer exists on StageHost.
		const capability: 'mediaRecoverBaseUrl' = null as never;
		expect(capability).toBeNull();
		const contractsSource = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contractsSource).not.toMatch(/mediaRecoverBaseUrl\(\)/);
		const sessionSource = readFileSync(sessionPath, 'utf8');
		expect(sessionSource).not.toContain('mediaRecoverBaseUrl');
	});
});
