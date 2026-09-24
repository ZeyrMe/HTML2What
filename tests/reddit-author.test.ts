import { describe, test, expect } from 'vitest';
import { parseDocument } from './helpers';
import { read } from '../src/node';

const REDDIT_URL = 'https://www.reddit.com/r/test/comments/abc123/test_post/';

const NEW_REDDIT_NO_COMMENTS_HTML = `
<html>
<head>
<title>Test Post : test</title>
</head>
<body>
<h1>Test Post Title</h1>
<shreddit-post
  author="original_poster"
  subreddit-prefixed-name="r/test"
  post-title="Test Post Title"
  score="42"
  comment-count="5"
  created-timestamp="2025-01-15T10:00:00Z"
  permalink="/r/test/comments/abc123/test_post/">
  <div slot="text-body"><p>This is the post body content.</p></div>
</shreddit-post>
<!-- No shreddit-comment elements: they haven't loaded yet -->
<span class="author">logged_in_user</span>
<span class="author">some_commenter</span>
</body>
</html>
`;

const NEW_REDDIT_WITH_COMMENTS_HTML = `
<html>
<head>
<title>Test Post : test</title>
</head>
<body>
<h1>Test Post Title</h1>
<shreddit-post
  author="original_poster"
  subreddit-prefixed-name="r/test"
  post-title="Test Post Title"
  score="42"
  comment-count="5"
  created-timestamp="2025-01-15T10:00:00Z"
  permalink="/r/test/comments/abc123/test_post/">
  <div slot="text-body"><p>This is the post body content.</p></div>
</shreddit-post>
<shreddit-comment author="commenter_one" depth="0" score="10"
  permalink="/r/test/comments/abc123/test_post/c1/"
  created="2025-01-15T11:00:00Z">
  <div slot="comment"><p>Nice post!</p></div>
</shreddit-comment>
<shreddit-comment author="commenter_two" depth="0" score="5"
  permalink="/r/test/comments/abc123/test_post/c2/"
  created="2025-01-15T12:00:00Z">
  <div slot="comment"><p>I agree.</p></div>
</shreddit-comment>
<span class="author">logged_in_user</span>
</body>
</html>
`;

describe('Reddit author extraction', () => {
	test('comments page without loaded comments returns only the post author, title, and site', async () => {
		const doc = parseDocument(NEW_REDDIT_NO_COMMENTS_HTML, REDDIT_URL);
		const result = await read(doc, { url: REDDIT_URL });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const claim = (key: string) => result.profile.metadata.claims.find(item => item.key === key)?.value;

		expect(claim('author')).toBe('original_poster');
		expect(claim('site')).toBe('r/test');
		expect(claim('title')).toBe('Test Post Title');
	});

	test('comments page with loaded comments returns only the post author', async () => {
		const doc = parseDocument(NEW_REDDIT_WITH_COMMENTS_HTML, REDDIT_URL);
		const result = await read(doc, { url: REDDIT_URL });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;

		expect(result.profile.metadata.claims.find(item => item.key === 'author')?.value).toBe('original_poster');
	});
});
