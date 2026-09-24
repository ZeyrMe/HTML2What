import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApplicationExtraction } from '../../src/application/extract';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { adaptExtractorSource } from '../../src/sources/extractor-stage';
import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorOutput
} from '../../src/sources/contracts';
import { parseDocument } from '../helpers';

const URL_ = 'https://stage-contract.example/article';
const LONG_TEXT = Array.from({ length: 220 }, (_, index) => `word${index}`).join(' ');

/** Minimal local structural fixtures (RFC-6201 Story D): each implements
 * the closed `SourceExtractor` structural contract directly — there is no
 * shared base class anymore. */
class SelectorFixtureExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions,
	) {}

	canExtract(): boolean {
		return true;
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		return {
			content: '',
			contentHtml: '<article>HTML path must not win</article>',
			contentSelector: '#extractor-target',
			variables: {
				title: 'Selector title',
				site: 'Selector site'
			}
		};
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

class HtmlFixtureExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions,
	) {}

	canExtract(): boolean {
		return true;
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		return {
			content: '',
			contentHtml: `<article data-defuddle><p>${LONG_TEXT}</p><img src="javascript:alert(1)" onerror="alert(1)"></article>`,
			variables: {
				title: 'HTML title',
				site: 'HTML site'
			}
		};
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

class MissingSelectorFixtureExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions,
	) {}

	canExtract(): boolean {
		return true;
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		return {
			content: '',
			contentHtml: '<article>HTML fallback must not win</article>',
			contentSelector: '#missing-extractor-target',
			variables: {
				title: 'Fallback title',
				site: 'Fallback site'
			}
		};
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

class InvalidSelectorFixtureExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions,
	) {}

	canExtract(): boolean {
		return true;
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		return {
			content: '',
			contentHtml: '<article>HTML fallback must not win</article>',
			contentSelector: '[',
			variables: {
				title: 'Invalid selector title',
				site: 'Invalid selector site'
			}
		};
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 extractor source stage classification', () => {
	// RFC-6201: the historical three-way legacy classification
	// (selector / selector-miss fallback / html) is collapsed to a two-value
	// source stage contract — `selector` (carrying a `matched` flag for the
	// recoverable miss) and `html`. The dead legacy diagnostics array was
	// removed with it; runtime behavior in the session is unchanged.
	test('adapts a matching contentSelector into a selector stage input with matched true', () => {
		const document = parseDocument('<html><body><article id="target">Selected</article></body></html>', URL_);
		const input = adaptExtractorSource(document, {
			content: '',
			contentHtml: '<article>Ignored HTML</article>',
			contentSelector: '#target'
		});

		expect(input.kind).toBe('selector');
		if (input.kind !== 'selector') throw new Error('expected selector stage input');
		expect(input.contentSelector).toBe('#target');
		expect(input.matched).toBe(true);
		expect(Object.isFrozen(input)).toBe(true);
	});

	test('adapts contentHtml into a direct HTML stage input', () => {
		const document = parseDocument('<html><body></body></html>', URL_);
		const contentHtml = '<article><p>Extractor HTML</p></article>';
		const input = adaptExtractorSource(document, {
			content: contentHtml,
			contentHtml
		});

		expect(input.kind).toBe('html');
		if (input.kind !== 'html') throw new Error('expected HTML stage input');
		expect(input.contentHtml).toBe(contentHtml);
		expect(Object.isFrozen(input)).toBe(true);
	});

	test('records a recoverable selector miss as matched false, not a distinct stage', () => {
		const document = parseDocument('<html><body><article>Automatic fallback</article></body></html>', URL_);
		const input = adaptExtractorSource(document, {
			content: '',
			contentHtml: '<article>Ignored HTML</article>',
			contentSelector: '#missing'
		});

		expect(input.kind).toBe('selector');
		if (input.kind !== 'selector') throw new Error('expected selector stage input');
		expect(input.contentSelector).toBe('#missing');
		expect(input.matched).toBe(false);
		expect(Object.isFrozen(input)).toBe(true);
	});

	test('propagates a structurally invalid selector to the caller', () => {
		const document = parseDocument('<html><body><article>Content</article></body></html>', URL_);
		expect(() =>
			adaptExtractorSource(document, {
				content: '',
				contentHtml: '<article>Ignored HTML</article>',
				contentSelector: '['
			})
		).toThrow();
	});
});

describe('RFC-2201 Story C extractor integration', () => {
	// RFC-6201 Story D batch 4 — migrated off `tests/helpers/legacy-facade`:
	// the pipeline is consumed through the application canonical extraction
	// boundary (`extractCanonicalAsync`, the same boundary hard-fork `read`
	// uses), so no legacy `Defuddle` response escapes this test. The legacy
	// `content`/`title`/`site` response fields map onto the canonical
	// `contentHtml`/`metadata` payload; `extractorType` stays a canonical
	// extraction field and is not promoted to the public read/export API.
	test('runs contentSelector through the existing pipeline and keeps extractor metadata', async () => {
		const document = parseDocument(`
			<html><body>
				<article id="extractor-target"><p>SELECTOR_MARKER ${LONG_TEXT}</p></article>
				<aside>OUTSIDE_MARKER</aside>
			</body></html>
		`, URL_);
		const findExtractor = vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new SelectorFixtureExtractor(doc, url, schemaOrgData, options)
		);

		const extraction = createApplicationExtraction({
			document,
			url: URL_,
			options: { url: URL_, useAsync: false },
		});
		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		if (result.status !== 'success') throw new Error('expected canonical extraction success');
		expect(result.contentHtml).toContain('SELECTOR_MARKER');
		expect(result.contentHtml).not.toContain('HTML path must not win');
		expect(result.contentHtml).not.toContain('OUTSIDE_MARKER');
		expect(result.metadata.title).toBe('Selector title');
		expect(result.metadata.site).toBe('Selector site');
		expect(result.extractorType).toBe('selectorfixture');
		expect(findExtractor).toHaveBeenCalledTimes(1);
	});

	test('keeps contentHtml on the direct sanitized extractor path', async () => {
		const document = parseDocument(`
			<html><body><article><p>SOURCE_PAGE_MARKER ${LONG_TEXT}</p></article></body></html>
		`, URL_);
		const findExtractor = vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new HtmlFixtureExtractor(doc, url, schemaOrgData, options)
		);

		const extraction = createApplicationExtraction({
			document,
			url: URL_,
			options: { url: URL_, useAsync: false },
		});
		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		if (result.status !== 'success') throw new Error('expected canonical extraction success');
		expect(result.contentHtml).toContain('word219');
		expect(result.contentHtml).not.toContain('SOURCE_PAGE_MARKER');
		expect(result.contentHtml).not.toMatch(/\sonerror=/i);
		expect(result.contentHtml).not.toMatch(/javascript\s*:/i);
		expect(result.metadata.title).toBe('HTML title');
		expect(result.metadata.site).toBe('HTML site');
		expect(result.extractorType).toBe('htmlfixture');
		expect(findExtractor).toHaveBeenCalledTimes(1);
	});

	test('falls back to automatic location when an extractor selector misses', async () => {
		const document = parseDocument(`
			<html><body><article><p>AUTO_FALLBACK_MARKER ${LONG_TEXT}</p></article></body></html>
		`, URL_);
		const findExtractor = vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new MissingSelectorFixtureExtractor(doc, url, schemaOrgData, options)
		);

		const extraction = createApplicationExtraction({
			document,
			url: URL_,
			options: { url: URL_, useAsync: false },
		});
		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		if (result.status !== 'success') throw new Error('expected canonical extraction success');
		expect(result.contentHtml).toContain('AUTO_FALLBACK_MARKER');
		expect(result.contentHtml).not.toContain('HTML fallback must not win');
		expect(result.metadata.title).toBe('Fallback title');
		expect(result.metadata.site).toBe('Fallback site');
		expect(result.extractorType).toBe('missingselectorfixture');
		expect(findExtractor).toHaveBeenCalledTimes(1);
	});

	test('keeps extractor metadata when an invalid selector reaches error fallback', async () => {
		const document = parseDocument(`
			<html><body><article><p>ERROR_FALLBACK_MARKER ${LONG_TEXT}</p></article></body></html>
		`, URL_);
		const findExtractor = vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new InvalidSelectorFixtureExtractor(doc, url, schemaOrgData, options)
		);

		const extraction = createApplicationExtraction({
			document,
			url: URL_,
			options: { url: URL_, useAsync: false },
		});
		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		if (result.status !== 'success') throw new Error('expected canonical extraction success');
		expect(result.contentHtml).toContain('ERROR_FALLBACK_MARKER');
		expect(result.contentHtml).not.toContain('HTML fallback must not win');
		expect(result.metadata.title).toBe('Invalid selector title');
		expect(result.metadata.site).toBe('Invalid selector site');
		expect(result.extractorType).toBe('invalidselectorfixture');
		expect(findExtractor).toHaveBeenCalledTimes(1);
	});
});
