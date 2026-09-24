import { ConversationMessage, ConversationMetadata, Footnote } from './conversation-contracts';
import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';
import { escapeHtml } from '../utils/dom';
import { countHtmlWords } from '../utils';

/**
 * RFC-6201 incremental migration: the conversation-family base is now a
 * source-owned abstract extractor implementing the closed `SourceExtractor`
 * structural contract directly (src/sources/contracts.ts). It deliberately
 * owns only the conversation-family context — the working document, the
 * page URL, schema.org data, and the source extractor options — and is NOT
 * a subclass of the legacy extractor base (`src/extractors/_base.ts`) nor
 * a compatibility adapter. The remaining concrete extractors stay on the
 * legacy base until their own migrations.
 */
export abstract class ConversationExtractor {
	protected document: Document;
	protected url: string;
	protected schemaOrgData?: unknown;
	protected options: SourceExtractorOptions;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
		this.url = url;
		this.schemaOrgData = schemaOrgData;
		this.options = options || {};
	}

	get extractorOptions(): Readonly<SourceExtractorOptions> {
		return this.options;
	}

	get schemaData(): unknown {
		return this.schemaOrgData;
	}

	abstract canExtract(): boolean;
	protected abstract extractMessages(): ConversationMessage[];
	protected abstract getMetadata(): ConversationMetadata;
	protected getFootnotes(): Footnote[] {
		return [];
	}

	extract(): SourceExtractorOutput {
		const messages = this.extractMessages();
		const metadata = this.getMetadata();
		const footnotes = this.getFootnotes();
		const rawContentHtml = this.createContentHtml(messages, footnotes);

		// RFC-6201: the conversation extractor no longer re-enters the application
		// extraction session on a scratch document. It returns the generated HTML
		// directly; sanitization/normalization stays owned by the main application
		// extraction path (extractor HTML sanitization and the canonical
		// source-extractor export).
		const wordCount = countHtmlWords(rawContentHtml);

		return {
			content: rawContentHtml,
			contentHtml: rawContentHtml,
			extractedContent: {
				messageCount: messages.length.toString(),
			},
			variables: {
				title: metadata.title || 'Conversation',
				site: metadata.site,
				description: metadata.description || `${metadata.site} conversation with ${messages.length} messages`,
				wordCount: wordCount > 0 ? wordCount.toString() : '',
			}
		};
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}

	protected createContentHtml(messages: ConversationMessage[], footnotes: Footnote[]): string {
		const messagesHtml = messages.map((message, index) => {
			const timestampHtml = message.timestamp ?
				`<div class="message-timestamp">${escapeHtml(message.timestamp)}</div>` : '';

			// Check if content already has paragraph tags
			const hasParagraphs = /<p[^>]*>[\s\S]*?<\/p>/i.test(message.content);
			// The one value that is deliberately raw: subclasses build it from page
			// nodes they have already serialized. Everything else here is escaped.
			const contentHtml = hasParagraphs ? message.content : `<p>${message.content}</p>`;

			// Add metadata to data attributes. The key becomes part of an attribute
			// name, where escaping does not apply. A key holding a space or a quote
			// would start a new attribute, so restrict it to the characters a name
			// can hold and drop anything else.
			const dataAttributes = message.metadata ?
				Object.entries(message.metadata)
					.filter(([key]) => /^[a-z][a-z0-9-]*$/i.test(key))
					.map(([key, value]) => `data-${key}="${escapeHtml(value)}"`)
					.join(' ') : '';

			return `
			<div class="message message-${escapeHtml(message.author.toLowerCase())}" ${dataAttributes}>
				<div class="message-header">
					<p class="message-author"><strong>${escapeHtml(message.author)}</strong></p>
					${timestampHtml}
				</div>
				<div class="message-content">
					${contentHtml}
				</div>
			</div>${index < messages.length - 1 ? '\n<hr>' : ''}`;
		}).join('\n').trim();

		// Add footnotes section if we have any. `footnote.text` is raw HTML by
		// contract (subclasses build a full <a> into it), so it is escaped at each
		// construction site instead of here.
		const footnotesHtml = footnotes.length > 0 ? `
			<div id="footnotes">
				<ol>
					${footnotes.map((footnote, index) => `
						<li class="footnote" id="fn:${index + 1}">
							<p>
							${footnote.text}&nbsp;<a href="#fnref:${index + 1}" class="footnote-backref">↩</a>
							</p>
						</li>
					`).join('')}
				</ol>
			</div>` : '';

		return `${messagesHtml}\n${footnotesHtml}`.trim();
	}
}
