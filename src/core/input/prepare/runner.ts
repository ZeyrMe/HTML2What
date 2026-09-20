/**
 * RFC-2103 Story A — Preparation runner.
 *
 * Runs an ordered sequence of preparation passes over the input document and
 * snapshots page metadata before any pass (or later pipeline stage) can
 * mutate the DOM.
 *
 * Contract:
 * - Passes run in ascending `order`; ties keep caller-provided order.
 * - A pass that throws does not abort the run: it is recorded as a
 *   `preparation-pass-failed` diagnostic and the remaining passes still run.
 * - The metadata snapshot (title, base URL, meta tags, JSON-LD) is an
 *   independent value copy: later mutations of `document` cannot change it.
 *
 * Module constraints:
 * - No concrete DOM imports and no host globals (`window`, `document`,
 *   `DOMParser`); the document is always the injected parameter.
 * - No global or module-level mutable state; each call is self-contained.
 */

/** One preparation step applied to the input document in place. */
export interface PreparationPass {
	/** Stable, unique identifier for diagnostics. */
	readonly id: string;
	/** Ascending run position; lower values run first. Ties keep caller order. */
	readonly order: number;
	/** Declarative guarantee that re-running the pass is a no-op. */
	readonly idempotent: boolean;
	/** Apply the pass in place. Throwing is allowed and isolated. */
	readonly run: (document: Document) => void;
}

/** A single `<meta>` entry captured before DOM mutation. */
export interface MetaTagSnapshot {
	readonly name?: string;
	readonly property?: string;
	readonly content: string;
}

/**
 * Independent value copy of page metadata, captured before any preparation
 * pass runs. Mutations of the source document do not affect it.
 */
export interface PreparedMetadata {
	readonly title: string;
	readonly baseUrl: string;
	readonly metaTags: readonly MetaTagSnapshot[];
	/** Parsed JSON-LD blocks, in document order; unparseable blocks are skipped. */
	readonly jsonLd: readonly unknown[];
}

/** Diagnostic recorded when a preparation pass throws. */
export interface PreparationDiagnostic {
	readonly code: 'preparation-pass-failed';
	readonly passId: string;
	readonly message: string;
}

/** Options for {@link prepareDocument}. */
export interface PrepareOptions {
	/** Passes to run, in ascending `order`. Defaults to none. */
	readonly passes?: readonly PreparationPass[];
}

/** Result of one preparation run over the input document. */
export interface PreparedDocument {
	/** The same document instance, now mutated by the prepared passes. */
	readonly document: Document;
	/** Metadata snapshot taken before any pass ran. */
	readonly metadata: PreparedMetadata;
	/** One entry per pass that threw; empty when every pass succeeded. */
	readonly diagnostics: readonly PreparationDiagnostic[];
}

/**
 * Snapshot page metadata into independent values.
 *
 * - `title`: the document title as a string copy.
 * - `baseUrl`: the `<base href>` resolved against the document URL when
 *   relative, or the document URL when no base element is present.
 * - `metaTags`: every `<meta>` carrying a `name` or `property` attribute,
 *   in document order; each entry is a fresh object, so later attribute
 *   mutations are not visible here.
 * - `jsonLd`: parsed JSON from every `application/ld+json` script, in
 *   document order; unparseable blocks are skipped, and array blocks are
 *   flattened into individual entries.
 */
function snapshotMetadata(document: Document): PreparedMetadata {
	return Object.freeze({
		title: document.title,
		baseUrl: resolveBaseUrl(document),
		metaTags: snapshotMetaTags(document),
		jsonLd: snapshotJsonLd(document)
	});
}

/** Resolve the effective base URL, preferring `<base href>` over the document URL. */
function resolveBaseUrl(document: Document): string {
	const documentUrl = document.URL;
	const baseHref = document.querySelector('base[href]')?.getAttribute('href') ?? '';

	if (baseHref.trim() !== '') {
		try {
			return new URL(baseHref, documentUrl).href;
		} catch {
			// Relative href without a usable document URL: keep it verbatim.
			return baseHref;
		}
	}

	return documentUrl;
}

/** Copy `<meta name|property content>` entries in document order. */
function snapshotMetaTags(document: Document): readonly MetaTagSnapshot[] {
	const tags: MetaTagSnapshot[] = [];
	for (const element of document.querySelectorAll('meta')) {
		const name = element.getAttribute('name');
		const property = element.getAttribute('property');
		if (name === null && property === null) continue;

		tags.push(Object.freeze({
			...(name !== null ? { name } : {}),
			...(property !== null ? { property } : {}),
			content: element.getAttribute('content') ?? ''
		}));
	}
	return Object.freeze(tags);
}

/** Parse JSON-LD blocks in document order; skip unparseable blocks. */
function snapshotJsonLd(document: Document): readonly unknown[] {
	const entries: unknown[] = [];
	for (const element of document.querySelectorAll('script[type="application/ld+json"]')) {
		const text = element.textContent ?? '';
		if (text.trim() === '') continue;

		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			continue;
		}

		if (Array.isArray(parsed)) {
			entries.push(...parsed);
		} else {
			entries.push(parsed);
		}
	}
	return Object.freeze(entries);
}

/**
 * Prepare the input document.
 *
 * Order of operations is fixed: the metadata snapshot is taken first (so it
 * reflects the pre-preparation state), then passes run in ascending `order`.
 * A throwing pass is isolated as a `preparation-pass-failed` diagnostic and
 * does not stop later passes.
 */
export function prepareDocument(document: Document, options?: PrepareOptions): PreparedDocument {
	const metadata = snapshotMetadata(document);
	const passes = options?.passes ?? [];
	const ordered = Array.from(passes)
		.map((pass, index) => ({ pass, index }))
		.sort((a, b) => a.pass.order - b.pass.order || a.index - b.index)
		.map(entry => entry.pass);

	const diagnostics: PreparationDiagnostic[] = [];
	for (const pass of ordered) {
		try {
			pass.run(document);
		} catch (error) {
			diagnostics.push(Object.freeze({
				code: 'preparation-pass-failed',
				passId: pass.id,
				message: error instanceof Error ? error.message : String(error)
			}));
		}
	}

	return Object.freeze({
		document,
		metadata,
		diagnostics: Object.freeze(diagnostics)
	});
}
