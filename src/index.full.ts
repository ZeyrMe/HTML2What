import { Defuddle as DefuddleBase } from './defuddle';
import { DefuddleOptions, DefuddleResponse } from './types';
import { createMarkdownContent } from './markdown';
import { LegacyMarkdownExporter } from './exporters/legacy-markdown';
import { createNormalizedHtml } from './exporters/contracts';

// Export types
export type { DefuddleOptions, DefuddleResponse };

// Export standalone markdown conversion
export { createMarkdownContent };

// RFC-2302 Story C: route markdown conversion through the exporter port.
// Only normalized HTML crosses the export boundary — no page Document and no
// page URL (the legacy renderer ignores its URL argument, and normalized HTML
// already carries resolved absolute URLs). Response fields and byte behavior
// are unchanged: `markdown` replaces `content`, `separateMarkdown`
// populates `contentMarkdown`.
function applyLegacyMarkdown(result: DefuddleResponse, options: DefuddleOptions): void {
	if (!options.markdown && !options.separateMarkdown) return;
	const exporter = new LegacyMarkdownExporter();
	const markdown = exporter.export(createNormalizedHtml(result.content)).output;
	if (options.markdown) {
		result.content = markdown;
	} else {
		result.contentMarkdown = markdown;
	}
}

class Defuddle {
	static readonly createMarkdownContent = createMarkdownContent;
	private defuddle: DefuddleBase;
	private options: DefuddleOptions;

	constructor(doc: Document, options: DefuddleOptions = {}) {
		this.defuddle = new DefuddleBase(doc, options);
		this.options = options;
	}

	parse(): DefuddleResponse {
		const result = this.defuddle.parse();
		applyLegacyMarkdown(result, this.options);
		return result;
	}

	async parseAsync(): Promise<DefuddleResponse> {
		const result = await this.defuddle.parseAsync();
		applyLegacyMarkdown(result, this.options);
		return result;
	}
}

// Export Defuddle as default
export default Defuddle;

// This file exists to ensure proper type generation for the full bundle
// The actual math module switching is handled by webpack's alias configuration
