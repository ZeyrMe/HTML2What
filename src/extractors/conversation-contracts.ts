/**
 * Conversation extractor business contracts (RFC-6201 source-contract
 * closeout).
 *
 * These are the extractor-local business types shared by the conversation
 * extractors (`_conversation`, chatgpt, claude, gemini, grok) and their XSS
 * regression tests. They previously lived in the legacy
 * `src/types` extractor module; that module is deleted and these types
 * are intentionally kept extractor-local — they are not engine-wide public
 * types and must not migrate into Profile or `src/sources/contracts`.
 *
 * Module constraints: pure types only, no runtime, no DOM, no imports.
 */

/** A single chat turn captured by a conversation extractor. */
export interface ConversationMessage {
	author: string;
	content: string;
	timestamp?: string;
	metadata?: {
		role: string;
		[key: string]: string;
	};
}

/** Page-level metadata describing the extracted conversation. */
export interface ConversationMetadata {
	title: string;
	site: string;
	url: string;
	messageCount: number;
	description?: string;
}

/** A citation footnote attached below the rendered conversation. */
export interface Footnote {
	url: string;
	text: string;
}
