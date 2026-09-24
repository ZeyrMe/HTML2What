import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';
import { bbcodeToHtml } from '../utils/bbcode';
import { getNumber, getRecord, getString, isRecord } from '../utils/unknown';

interface PartnerEventData {
	announcementBody: {
		body: string;
		headline: string;
		posttime?: number;
	};
	eventName: string;
}

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document. It is not a
 * subclass of the legacy base (`src/extractors/_base.ts`), a base clone,
 * or a compatibility adapter.
 */
export class BbcodeDataExtractor {
	private document: Document;
	private eventData: PartnerEventData | null | undefined;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
	}

	canExtract(): boolean {
		return !!this.getEventData()?.announcementBody.body;
	}

	extract(): SourceExtractorOutput {
		const event = this.getEventData();
		if (!event) return { content: '', contentHtml: '' };
		const body = event.announcementBody;
		const contentHtml = bbcodeToHtml(body.body || '');
		const title = body.headline || event.eventName;
		const published = body.posttime
			? new Date(body.posttime * 1000).toISOString()
			: '';
		const author = this.getGroupName();

		return {
			content: contentHtml,
			contentHtml,
			extractedContent: {},
			variables: {
				title,
				author,
				published,
			},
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

	private getEventData(): PartnerEventData | null {
		if (this.eventData === undefined) {
			const data = this.parseConfigAttr('data-partnereventstore');
			const body = getRecord(data, 'announcement_body');
			const content = getString(body, 'body');
			this.eventData = body && content ? {
				announcementBody: {
					body: content,
					headline: getString(body, 'headline') || '',
					posttime: getNumber(body, 'posttime'),
				},
				eventName: getString(data, 'event_name') || '',
			} : null;
		}
		return this.eventData;
	}

	private getGroupName(): string {
		const data = this.parseConfigAttr('data-groupvanityinfo');
		return getString(data, 'group_name') || '';
	}

	private parseConfigAttr(attr: string): unknown {
		const config = this.document.querySelector('#application_config');
		const raw = config?.getAttribute(attr);
		if (!raw) return null;

		try {
			const value: unknown = JSON.parse(raw);
			const first = Array.isArray(value) ? value[0] : value;
			return isRecord(first) ? first : null;
		} catch {
			return null;
		}
	}
}
