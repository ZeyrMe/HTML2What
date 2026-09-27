import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import {
	DEFAULT_PARSE_OPTIONS,
	normalizeExplicitUrl,
	createExtractionRuntimeBase,
	prepareExtractionRuntime,
	type ExtractionRuntime
} from '../../src/application/runtime';
import { ReadInputError, WorkingDocumentCloneError } from '../../src/application/errors';

/**
 * RFC-7201 Story A — extraction runtime record + preparation boundary.
 *
 * `prepareExtractionRuntime` (src/application/runtime.ts) is the explicit
 * preparation entry: context creation, the timed ownership clone, and the
 * shadow-DOM/streaming-SSR/attribute-casing passes. These tests lock:
 *
 * - the factory returns fresh cache state (flags false, caches undefined);
 * - the ownership clone: the caller's document is never mutated and the
 *   runtime working document is a distinct Document;
 * - empty explicit URLs normalize to "unspecified";
 * - invalid input and clone failures stay fail-closed with the historical
 *   structured error types (ReadInputError / WorkingDocumentCloneError).
 */

const PAGE_URL = 'https://example.com/rfc-7201';

describe('RFC-7201 extraction runtime preparation', () => {
	test('factory returns fresh runtime with unpopulated caches and merged defaults', () => {
		const source = parseDocument(
			'<html><head><title>t</title></head><body><p>Hello runtime</p></body></html>',
			PAGE_URL
		);
		const runtime = prepareExtractionRuntime(source, { debug: true });

		expect(runtime.sourceDoc).toBe(source);
		expect(runtime.doc).not.toBe(source);
		expect(runtime.schemaOrgExtracted).toBe(false);
		expect(runtime.schemaOrgData).toBeUndefined();
		expect(runtime.metaTags).toBeUndefined();
		expect(runtime.metadata).toBeUndefined();
		expect(runtime.mobileStyles).toBeUndefined();
		expect(runtime.smallImages).toBeUndefined();
		expect(runtime.entryCloneMs).toBe(0);
		expect(runtime.debug).toBe(true);
		expect(runtime.context.source.url).toBe(PAGE_URL);
		// Parse defaults are merged into the effective options.
		expect(runtime.options).toEqual({
			...DEFAULT_PARSE_OPTIONS,
			debug: true,
			url: PAGE_URL
		});
	});

	test('preparation takes ownership via clone: source stays untouched, working doc is a distinct Document', () => {
		const sourceHtml =
			'<html><head><title>ownership</title></head><body><main><p>Content</p></main></body></html>';
		const source = parseDocument(sourceHtml, PAGE_URL);
		const before = source.documentElement!.outerHTML;

		const runtime = prepareExtractionRuntime(source);
		// Mutating the working document must not leak into the source.
		runtime.doc.body?.setAttribute('data-mutated', 'yes');
		runtime.doc.body && (runtime.doc.body.textContent = 'rewritten');

		expect(runtime.doc).not.toBe(source);
		expect(runtime.doc.constructor).toBe(source.constructor);
		expect(source.documentElement!.outerHTML).toBe(before);
		expect(runtime.doc.body?.getAttribute('data-mutated')).toBe('yes');
	});

	test('base runtime aliases the source document until preparation runs', () => {
		const source = parseDocument('<html><body><p>x</p></body></html>', PAGE_URL);
		const runtime = createExtractionRuntimeBase(source);
		expect(runtime.doc).toBe(source);
		expect(runtime.entryCloneMs).toBe(0);
	});

	test('normalizeExplicitUrl maps empty string to undefined and keeps meaningful URLs', () => {
		expect(normalizeExplicitUrl('')).toBeUndefined();
		expect(normalizeExplicitUrl(undefined)).toBeUndefined();
		expect(normalizeExplicitUrl(PAGE_URL)).toBe(PAGE_URL);
	});

	test('invalid input stays fail-closed with ReadInputError', () => {
		const source = parseDocument('<html><body><p>x</p></body></html>', PAGE_URL);
		expect(() => prepareExtractionRuntime(source, { url: 'not-an-absolute-url' })).toThrow(
			ReadInputError
		);
		expect(() => createExtractionRuntimeBase(source, { url: 'not-an-absolute-url' })).toThrow(
			ReadInputError
		);
	});

	test('clone failure stays fail-closed with WorkingDocumentCloneError and never falls back to the source', () => {
		const brokenCloneStub: unknown = {
			URL: PAGE_URL,
			cloneNode(this: never) {
				throw new Error('clone boom');
			}
		};
		expect(() => prepareExtractionRuntime(brokenCloneStub as Document)).toThrow(WorkingDocumentCloneError);

		const urlOnlyStub: unknown = { URL: PAGE_URL };
		expect(() => prepareExtractionRuntime(urlOnlyStub as Document)).toThrow(WorkingDocumentCloneError);
	});

	test('runtime type is a plain record (no hidden session machinery)', () => {
		const source = parseDocument('<html><body><p>x</p></body></html>', PAGE_URL);
		const runtime: ExtractionRuntime = prepareExtractionRuntime(source);
		// The record owns its caches directly; writing a cache is visible on it.
		const keys = Object.keys(runtime).sort();
		expect(keys).toEqual([
			'context',
			'debug',
			'doc',
			'entryCloneMs',
			'metaTags',
			'metadata',
			'mobileStyles',
			'options',
			'schemaOrgData',
			'schemaOrgExtracted',
			'smallImages',
			'sourceDoc'
		]);
	});
});
