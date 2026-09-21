import { describe, expect, test } from 'vitest';
import {
	createDocumentNode,
	createImageNode,
	createLinkNode,
	createNodeId,
	createParagraphNode,
	createTextNode
} from '../../src/profile/nodes';
import {
	escapeHtmlAttribute,
	escapeHtmlText
} from '../../src/exporters/html/escaping';
import { serializeHtmlFragment } from '../../src/exporters/html/serializer';
import type { ValidatedDocumentProfile } from '../../src/exporters/contracts';
import { validatedProfile } from '../helpers/profile-fixtures';

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5204 Story A safe HTML serializer', () => {
	test('escapes text and double-quoted attributes exactly once', () => {
		expect(escapeHtmlText('<script>&"')).toBe('&lt;script&gt;&amp;"');
		expect(escapeHtmlAttribute('a"&<')).toBe('a&quot;&amp;&lt;');
	});

	test('rebuilds safe HTML from Profile semantics without raw DOM attributes', () => {
		const content = createDocumentNode(nodeId('n1'), [
			createParagraphNode(nodeId('n2'), [
				createTextNode(nodeId('n3'), '<script>safe & text</script>'),
				createLinkNode(
					nodeId('n4'),
					'https://example.com/?a=1&b=2',
					[createTextNode(nodeId('n5'), 'link "label"')],
					'quoted "title"'
				),
				createImageNode(nodeId('n6'), 'https://example.com/image.png', 'alt <x>', 'image "title"')
			])
		]);
		const result = serializeHtmlFragment(validatedProfile(content));

		expect(result.output).toContain('&lt;script&gt;safe &amp; text&lt;/script&gt;');
		expect(result.output).toContain('href="https://example.com/?a=1&amp;b=2"');
		expect(result.output).toContain('title="quoted &quot;title&quot;"');
		expect(result.output).toContain('alt="alt &lt;x&gt;"');
		expect(result.output).not.toMatch(/<(script|style|template|svg)\b/i);
		expect(result.output).not.toMatch(/\s(on[a-z]+|class|id|style)=/i);
		expect(result.diagnostics).toEqual([]);
	});

	test('drops dangerous URLs and reports a stable diagnostic', () => {
		const content = createDocumentNode(nodeId('n10'), [
			createParagraphNode(nodeId('n11'), [
				createLinkNode(nodeId('n12'), 'java\nscript:alert(1)', [createTextNode(nodeId('n13'), 'bad')]),
				createImageNode(nodeId('n14'), 'data:image/svg+xml,<svg>', 'bad image')
			])
		]);
		const unsafeProfile = {
			...validatedProfile(createDocumentNode(nodeId('n15'), [])),
			content
		};
		const result = serializeHtmlFragment(unsafeProfile as ValidatedDocumentProfile);

		expect(result.output).toContain('<a>bad</a>');
		expect(result.output).not.toContain('javascript:');
		expect(result.output).not.toContain('<img');
		expect(result.diagnostics).toEqual([
			{ code: 'html/url-rejected', path: '/content/children/0/children/0/href' },
			{ code: 'html/url-rejected', path: '/content/children/0/children/1/src' }
		]);
	});
});
