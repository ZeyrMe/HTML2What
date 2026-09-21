/**
 * RFC-4406 Story A - reviewed migration inventory for platform extractors.
 *
 * This module is pure contract data. It deliberately does not import the
 * registry, DOM types, fetch, or extractor implementations. The registry
 * snapshot is supplied by the owner at validation time so the inventory can
 * be checked without introducing a registry -> inventory cycle.
 */

export type ExtractorInputMode = 'dom' | 'selector' | 'html' | 'api' | 'async-api';
export type ExtractorBypass = 'none' | 'legacy-response' | 'network-fetch';

export interface ExtractorMigrationEntry {
	readonly extractorId: string;
	readonly extractorName: string;
	/** True for a concrete registry registration; false for shared base classes. */
	readonly registry: boolean;
	readonly urlMatch: string;
	readonly domMatch: string;
	readonly inputModes: readonly ExtractorInputMode[];
	readonly bypass: ExtractorBypass;
	readonly reusableHandlers: readonly string[];
	readonly fixture: string;
	readonly targetModule: string;
}

const fixture = (name: string): string => `tests/fixtures/${name}`;

const entries: readonly ExtractorMigrationEntry[] = [
	{ extractorId: 'xarticle', extractorName: 'XArticleExtractor', registry: true, urlMatch: 'x.com/twitter.com', domMatch: 'article-content-or-tweet', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'media', 'footnote'], fixture: fixture('general--x.com-article.html'), targetModule: 'src/sources/adapters/x-article.ts' },
	{ extractorId: 'twitter', extractorName: 'TwitterExtractor', registry: true, urlMatch: 'twitter.com/x.com', domMatch: 'tweet-thread', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['media', 'footnote'], fixture: fixture('issues--161-x-status-url-author.html'), targetModule: 'src/sources/adapters/twitter.ts' },
	{ extractorId: 'xoembed', extractorName: 'XOembedExtractor', registry: true, urlMatch: 'x.com/twitter.com', domMatch: 'oembed-metadata', inputModes: ['api', 'dom'], bypass: 'network-fetch', reusableHandlers: ['media'], fixture: fixture('general--x.com-article.html'), targetModule: 'src/sources/adapters/x-oembed.ts' },
	{ extractorId: 'gmail', extractorName: 'GmailExtractor', registry: true, urlMatch: 'mail.google.com', domMatch: 'mail-thread', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['footnote'], fixture: fixture('gmail--mail.google.com-mail-u-0-thread.html'), targetModule: 'src/sources/adapters/gmail.ts' },
	{ extractorId: 'reddit', extractorName: 'RedditExtractor', registry: true, urlMatch: 'reddit.com', domMatch: 'post-or-comment', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['media', 'footnote'], fixture: fixture('comments--old.reddit.com-r-test-comments-abc123-test_post.html'), targetModule: 'src/sources/adapters/reddit.ts' },
	{ extractorId: 'youtube', extractorName: 'YoutubeExtractor', registry: true, urlMatch: 'youtube.com/youtu.be', domMatch: 'video-player', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['media'], fixture: fixture('elements--embedded-videos.html'), targetModule: 'src/sources/adapters/youtube.ts' },
	{ extractorId: 'bilibili', extractorName: 'BilibiliExtractor', registry: true, urlMatch: 'bilibili.com', domMatch: 'video-player', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['media'], fixture: fixture('elements--embedded-videos.html'), targetModule: 'src/sources/adapters/bilibili.ts' },
	{ extractorId: 'hackernews', extractorName: 'HackerNewsExtractor', registry: true, urlMatch: 'news.ycombinator.com', domMatch: 'story-and-comments', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['footnote'], fixture: fixture('comments--news.ycombinator.com-item-id=12345678.html'), targetModule: 'src/sources/adapters/hackernews.ts' },
	{ extractorId: 'chatgpt', extractorName: 'ChatGPTExtractor', registry: true, urlMatch: 'chatgpt.com/c-or-share', domMatch: 'conversation-timeline', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['code', 'footnote'], fixture: fixture('extractor--chatgpt-post-thought-content.html'), targetModule: 'src/sources/adapters/conversation.ts' },
	{ extractorId: 'claude', extractorName: 'ClaudeExtractor', registry: true, urlMatch: 'claude.ai/chat-or-share', domMatch: 'conversation-timeline', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['code', 'footnote'], fixture: fixture('issues--272-x-localized-conversation-timeline.html'), targetModule: 'src/sources/adapters/conversation.ts' },
	{ extractorId: 'grok', extractorName: 'GrokExtractor', registry: true, urlMatch: 'grok.com/chat-or-share', domMatch: 'conversation-timeline', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['code', 'footnote'], fixture: fixture('issues--272-x-localized-conversation-timeline.html'), targetModule: 'src/sources/adapters/conversation.ts' },
	{ extractorId: 'gemini', extractorName: 'GeminiExtractor', registry: true, urlMatch: 'gemini.google.com/app', domMatch: 'conversation-timeline', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['code', 'footnote'], fixture: fixture('issues--272-x-localized-conversation-timeline.html'), targetModule: 'src/sources/adapters/conversation.ts' },
	{ extractorId: 'github', extractorName: 'GitHubExtractor', registry: true, urlMatch: 'github.com', domMatch: 'issue-or-pull-request', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'media', 'footnote', 'callout'], fixture: fixture('general--github.com-issue-56.html'), targetModule: 'src/sources/adapters/github.ts' },
	{ extractorId: 'linkedin', extractorName: 'LinkedInExtractor', registry: true, urlMatch: 'linkedin.com', domMatch: 'article-or-post', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media'], fixture: fixture('general--apnews-link-enhancement.html'), targetModule: 'src/sources/adapters/linkedin.ts' },
	{ extractorId: 'threads', extractorName: 'ThreadsExtractor', registry: true, urlMatch: 'threads.net/threads.com', domMatch: 'thread-post', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media', 'footnote'], fixture: fixture('general--x.com-article.html'), targetModule: 'src/sources/adapters/threads.ts' },
	{ extractorId: 'bluesky', extractorName: 'BlueskyExtractor', registry: true, urlMatch: 'bsky.app', domMatch: 'post-thread', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media'], fixture: fixture('general--x.com-article.html'), targetModule: 'src/sources/adapters/bluesky.ts' },
	{ extractorId: 'medium', extractorName: 'MediumExtractor', registry: true, urlMatch: 'medium.com', domMatch: 'article-body', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'media', 'footnote'], fixture: fixture('general--daringfireball.net-2025-02-the_iphone_16e.html'), targetModule: 'src/sources/adapters/medium.ts' },
	{ extractorId: 'c2wiki', extractorName: 'C2WikiExtractor', registry: true, urlMatch: 'wiki.c2.com', domMatch: 'wiki-page', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'footnote'], fixture: fixture('general--wikipedia.html'), targetModule: 'src/sources/adapters/c2-wiki.ts' },
	{ extractorId: 'substack', extractorName: 'SubstackExtractor', registry: true, urlMatch: 'substack.com', domMatch: 'article-body', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media', 'footnote'], fixture: fixture('general--substack-note.html'), targetModule: 'src/sources/adapters/substack.ts' },
	{ extractorId: 'nytimes', extractorName: 'NytimesExtractor', registry: true, urlMatch: 'nytimes.com', domMatch: 'article-body', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media', 'footnote'], fixture: fixture('general--apnews-link-enhancement.html'), targetModule: 'src/sources/adapters/nytimes.ts' },
	{ extractorId: 'wikipedia', extractorName: 'WikipediaExtractor', registry: true, urlMatch: 'wikipedia.org', domMatch: 'wiki-page', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'media', 'footnote'], fixture: fixture('general--wikipedia.html'), targetModule: 'src/sources/adapters/wikipedia.ts' },
	{ extractorId: 'mastodon', extractorName: 'MastodonExtractor', registry: true, urlMatch: 'mastodon-host/@user/id', domMatch: 'status-card', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media'], fixture: fixture('comments--mastodon.social-@user-12345678.html'), targetModule: 'src/sources/adapters/mastodon.ts' },
	{ extractorId: 'discourse', extractorName: 'DiscourseExtractor', registry: true, urlMatch: 'host/t/topic/id', domMatch: 'topic-posts', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['media', 'footnote'], fixture: fixture('comments--news.ycombinator.com-item-id=12345678.html'), targetModule: 'src/sources/adapters/discourse.ts' },
	{ extractorId: 'leetcode', extractorName: 'LeetCodeExtractor', registry: true, urlMatch: 'leetcode.com', domMatch: 'problem-description', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'math'], fixture: fixture('codeblocks--chatgpt-codemirror.html'), targetModule: 'src/sources/adapters/leetcode.ts' },
	{ extractorId: 'lwn', extractorName: 'LwnExtractor', registry: true, urlMatch: 'lwn.net', domMatch: 'article-body', inputModes: ['dom', 'selector'], bypass: 'none', reusableHandlers: ['code', 'footnote'], fixture: fixture('general--developer.mozilla.org-en-US-docs-Web-JavaScript-Reference-Global_Objects-Array.html'), targetModule: 'src/sources/adapters/lwn.ts' },
	{ extractorId: 'bbcodedata', extractorName: 'BbcodeDataExtractor', registry: true, urlMatch: 'fallback-any-url', domMatch: 'bbcode-data-or-article', inputModes: ['dom', 'html'], bypass: 'legacy-response', reusableHandlers: ['code', 'media', 'footnote'], fixture: fixture('extractor--bbcode-data.html'), targetModule: 'src/sources/adapters/bbcode-data.ts' },
	{ extractorId: 'base', extractorName: 'BaseExtractor', registry: false, urlMatch: 'abstract', domMatch: 'standard-document', inputModes: ['dom', 'selector', 'html', 'api'], bypass: 'none', reusableHandlers: ['all-families'], fixture: fixture('entry-point--js-article-content.html'), targetModule: 'src/sources/contracts.ts' },
	{ extractorId: 'conversation', extractorName: 'ConversationExtractor', registry: false, urlMatch: 'abstract-conversation', domMatch: 'conversation-timeline', inputModes: ['dom', 'api'], bypass: 'network-fetch', reusableHandlers: ['code', 'footnote'], fixture: fixture('extractor--chatgpt-post-thought-content.html'), targetModule: 'src/sources/adapters/conversation.ts' },
];

export const EXTRACTOR_MIGRATION_INVENTORY: readonly ExtractorMigrationEntry[] = Object.freeze(
	entries.map(entry => Object.freeze({
		...entry,
		inputModes: Object.freeze([...entry.inputModes]),
		reusableHandlers: Object.freeze([...entry.reusableHandlers]),
	})),
);

export interface RegistryInventoryEntry {
	readonly extractorId: string;
	readonly extractorName: string;
}

export interface ExtractorMigrationInventoryCheck {
	readonly ok: boolean;
	readonly missing: readonly string[];
	readonly duplicate: readonly string[];
	readonly unexpected: readonly string[];
}

/** Validate one and only one inventory row for every registered extractor. */
export function validateExtractorMigrationInventory(
	registryEntries: readonly RegistryInventoryEntry[],
): ExtractorMigrationInventoryCheck {
	const registered = registryEntries.map(entry => entry.extractorId);
	const rows = EXTRACTOR_MIGRATION_INVENTORY.filter(entry => entry.registry);
	const rowIds = rows.map(entry => entry.extractorId);
	const duplicates = rowIds.filter((id, index) => rowIds.indexOf(id) !== index);
	const missing = registered.filter(id => !rowIds.includes(id));
	const unexpected = rowIds.filter(id => !registered.includes(id));
	return Object.freeze({
		ok: missing.length === 0 && duplicates.length === 0 && unexpected.length === 0 && rows.length === registered.length,
		missing: Object.freeze([...new Set(missing)]),
		duplicate: Object.freeze([...new Set(duplicates)]),
		unexpected: Object.freeze([...new Set(unexpected)]),
	});
}
