// RFC-5301: the public API (read / exportDocument) intentionally is NOT
// re-exported here and is not a static member of this class. This UMD entry
// must stay limited to the legacy Defuddle API: statically pulling the
// public API into the bundle inflates its size and creates a UMD TDZ hazard
// ("Cannot access 'c' before initialization"). Consumers import the public
// API from `defuddle/node` (src/node.ts) or `src/public/*` directly.

import { Defuddle as DefuddleBase } from './defuddle';
import type { DefuddleOptions, DefuddleResponse } from './types';
import { createMarkdownContent } from './markdown';
import { renderMarkdownThroughProfile } from './stages/normalize/markdown-export-bridge';

// Export types
export type { DefuddleOptions, DefuddleResponse };

// Export standalone markdown conversion
export { createMarkdownContent };

// RFC-5102 Story C: markdown conversion crosses the Profile boundary —
// canonicalize → validate → built-in registry markdown exporter. The legacy
// Turndown renderer is off the production markdown/separateMarkdown path.
// Response fields and the non-throwing error policy are unchanged:
// `markdown` replaces `content`, `separateMarkdown` populates `contentMarkdown`.
function applyLegacyMarkdown(result: DefuddleResponse, options: DefuddleOptions, doc: Document): void {
	if (!options.markdown && !options.separateMarkdown) return;
	const markdown = renderMarkdownThroughProfile(doc, result.content, {
		title: result.title,
		description: result.description,
		author: result.author,
		published: result.published,
		site: result.site
	});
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
	private doc: Document;

	constructor(doc: Document, options: DefuddleOptions = {}) {
		this.defuddle = new DefuddleBase(doc, options);
		this.options = options;
		this.doc = doc;
	}

	parse(): DefuddleResponse {
		const result = this.defuddle.parse();
		applyLegacyMarkdown(result, this.options, this.doc);
		return result;
	}

	async parseAsync(): Promise<DefuddleResponse> {
		const result = await this.defuddle.parseAsync();
		applyLegacyMarkdown(result, this.options, this.doc);
		return result;
	}
}

// Export Defuddle as default
export default Defuddle;

// This file exists to ensure proper type generation for the full bundle
// The actual math module switching is handled by webpack's alias configuration
