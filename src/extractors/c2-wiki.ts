import { cancelResponse, readResponseJson } from '../utils/response';
import type {
	SourceExtractorOptions,
	SourceExtractorOutput,
} from '../sources/contracts';
import { escapeHtml, isDangerousUrl } from '../utils/dom';
import { getString } from '../utils/unknown';

const C2_API = 'https://c2.com/wiki/remodel/pages/';

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document, the effective
 * URL, and the runner options. It is not a subclass of the legacy base
 *, a base clone, or a compatibility adapter.
 */
export class C2WikiExtractor {
	private document: Document;
	private url: string;
	private schemaOrgData?: unknown;
	private options: SourceExtractorOptions;
	private pageTitle: string | null | undefined;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
		this.url = url;
		this.schemaOrgData = schemaOrgData;
		this.options = options || {};
	}

	/** Fetch through caller-injected fetch or the platform default. */
	private get fetch(): typeof globalThis.fetch {
		const fn = this.options.fetch || globalThis.fetch;
		return fn.bind(globalThis);
	}

	get extractorOptions(): Readonly<SourceExtractorOptions> {
		return this.options;
	}

	get schemaData(): unknown {
		return this.schemaOrgData;
	}

	canExtract(): boolean {
		return false;
	}

	canExtractAsync(): boolean {
		return this.getPageTitle() !== null;
	}

	prefersAsync(): boolean {
		return true;
	}

	extract(): SourceExtractorOutput {
		return { contentHtml: '' };
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		const title = this.getPageTitle();
		if (!title) return { contentHtml: '' };

		const response = await this.fetch(C2_API + title, { signal: AbortSignal.timeout(10_000) });
		if (!response.ok) {
			await cancelResponse(response);
			throw new Error(`C2 Wiki request failed: ${response.status}`);
		}
		const json = await readResponseJson(response);
		const text = getString(json, 'text');
		if (!text) return { contentHtml: '' };
		const date = getString(json, 'date');

		const words = title.replace(/([a-z])([A-Z])/g, '$1 $2');
		const contentHtml = this.renderPage(text, date);

		return {
			contentHtml,
			variables: {
				title: words,
				site: 'C2 Wiki',
					...(date ? { published: date } : {}),
			},
		};
	}

	private getPageTitle(): string | null {
		if (this.pageTitle !== undefined) return this.pageTitle;
		try {
			const search = new URL(this.url).search;
			const match = search.match(/[?&]([A-Za-z]\w*)/);
			this.pageTitle = match?.[1] || 'WelcomeVisitors';
		} catch {
			this.pageTitle = null;
		}
		return this.pageTitle;
	}

	renderPage(text: string, date?: string): string {
		const body = this.markup(text);
		const footer = date ? `<hr><p>Last edit ${escapeHtml(date)}</p>` : '';
		return `${body}${footer}`;
	}

	private markup(text: string): string {
		const lines = text.replace(/\\\n/g, ' ').split(/\r?\n/);
		const parts: string[] = [];
		let openTags: string[] = [];

		for (const line of lines) {
			// Escape source before generated wiki markup is added.
			const { html, openTags: nextTags } = this.applyBullets(escapeHtml(line), openTags);
			parts.push(this.applyInline(html));
			openTags = nextTags;
		}

		while (openTags.length > 0) {
			parts.push(`</${openTags.pop()}>`);
		}

		return parts.join('\n');
	}

	private applyBullets(text: string, openTags: string[]): { html: string; openTags: string[] } {
		const newOpenTags = [...openTags];
		let prefix = '';

		const closeToDepth = (depth: number, tag?: string) => {
			while (newOpenTags.length > depth) {
				prefix += `</${newOpenTags.pop()}>`;
			}
			if (tag && newOpenTags.length < depth) {
				prefix += `<${tag}>`;
				newOpenTags.push(tag);
			} else if (tag && newOpenTags.length === depth && newOpenTags[depth - 1] !== tag) {
				prefix += `</${newOpenTags.pop()}><${tag}>`;
				newOpenTags.push(tag);
			}
		};

		if (/^\s*$/.test(text)) {
			const inList = newOpenTags.some(t => t === 'ul' || t === 'ol' || t === 'dl');
			if (inList) return { html: '', openTags: newOpenTags };
			closeToDepth(0);
			return { html: prefix + '<p></p>', openTags: newOpenTags };
		}

		if (/^-----*/.test(text)) {
			closeToDepth(0);
			return { html: prefix + '<hr>', openTags: newOpenTags };
		}

		const dlMatch = text.match(/^(\t+)(.+):\t/);
		if (dlMatch?.[1]) {
			closeToDepth(dlMatch[1].length, 'dl');
			return { html: prefix + `<dt>${dlMatch[2]}<dd>` + text.slice(dlMatch[0].length), openTags: newOpenTags };
		}

		const tabUlMatch = text.match(/^(\t+)\*/);
		if (tabUlMatch?.[1]) {
			closeToDepth(tabUlMatch[1].length, 'ul');
			return { html: prefix + '<li>' + text.slice(tabUlMatch[0].length), openTags: newOpenTags };
		}

		const starUlMatch = text.match(/^(\*+)/);
		if (starUlMatch?.[1]) {
			closeToDepth(starUlMatch[1].length, 'ul');
			return { html: prefix + '<li>' + text.slice(starUlMatch[0].length), openTags: newOpenTags };
		}

		const olMatch = text.match(/^(\t+)\d+\.?/);
		if (olMatch?.[1]) {
			closeToDepth(olMatch[1].length, 'ol');
			return { html: prefix + '<li>' + text.slice(olMatch[0].length), openTags: newOpenTags };
		}

		if (/^\s/.test(text)) {
			closeToDepth(1, 'pre');
			return { html: prefix + text, openTags: newOpenTags };
		}

		closeToDepth(0);
		return { html: prefix + text, openTags: newOpenTags };
	}

	private applyInline(text: string): string {
		return text
			.replace(/'''(.*?)'''/g, '<strong>$1</strong>')
			.replace(/''(.*?)''/g, '<em>$1</em>')
			.replace(
				/\b(https?|ftp|mailto|file|telnet|news):(?:(?!&(?:lt|gt|quot);)[^\s<>[\]"'()])*(?:(?!&(?:lt|gt|quot);)[^\s<>[\]"'(),.?])/g,
				(url) => {
					// Already escaped before inline processing; avoid double-escaping &.
					if (isDangerousUrl(url)) return url;
					if (/\.(gif|jpg|jpeg|png)$/i.test(url)) {
						return `<img src="${escapeAttr(url)}">`;
					}
					return `<a href="${escapeAttr(url)}" rel="nofollow" target="_blank">${url}</a>`;
				}
			);
	}
}

function escapeAttr(text: string): string {
	return text.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
