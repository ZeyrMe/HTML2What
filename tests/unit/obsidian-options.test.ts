import { describe, expect, test } from 'vitest';
import { createDocumentProfile } from '../../src/profile/document';
import { createNodeId, createTextNode } from '../../src/profile/nodes';
import {
	createObsidianOptions,
	escapeObsidianYamlValue,
	isSafeVaultRelativePath,
	renderObsidianFrontmatter,
	convertObsidianWikiLink,
	resolveObsidianAttachmentPath,
} from '../../src/exporters/obsidian/options';

function nodeId(value = 'n1') {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5203 Story B Obsidian options', () => {
	test('escapes YAML scalars and emits only whitelisted claims in stable order', () => {
		const profile = createDocumentProfile(
			{
				claims: [
					{ key: 'description', value: 'line\n"quoted"', source: 'meta', confidence: 0.8 },
					{ key: 'title', value: 'low', source: 'a', confidence: 0.1 },
					{ key: 'title', value: 'high', source: 'b', confidence: 0.9 },
					{ key: 'site', value: null, source: 'meta', confidence: 1 },
				],
			},
			createTextNode(nodeId(), 'content'),
		);
		expect(escapeObsidianYamlValue('a\\b"c\nd')).toBe('a\\\\b\\"c d');
		expect(renderObsidianFrontmatter(profile)).toBe(
			'---\ntitle: "high"\ndescription: "line \\\"quoted\\\""\n---\n\n',
		);
	});

	test('copies explicit mappings and converts only explicitly mapped safe targets', () => {
		const targets = new Map([['https://example.test/note', 'Notes/Example#Intro']]);
		const options = createObsidianOptions({
			wikiLinks: { enabled: true, targets },
			attachments: { enabled: true, attachmentFolder: 'assets' },
		});
		targets.set('https://example.test/note', '../escape');
		expect(options.wikiLinks?.targets?.get('https://example.test/note')).toBe('Notes/Example#Intro');
		expect(Object.isFrozen(options.wikiLinks?.targets)).toBe(true);
		expect('set' in (options.wikiLinks?.targets ?? {})).toBe(false);
		expect('delete' in (options.wikiLinks?.targets ?? {})).toBe(false);
		expect(convertObsidianWikiLink('https://example.test/note', 'Read it', options.wikiLinks ?? {})).toEqual({
			status: 'wiki-link',
			markdown: '[[Notes/Example#Intro|Read it]]',
			diagnostics: [],
		});
		expect(convertObsidianWikiLink('https://example.test/other', 'Other', options.wikiLinks ?? {}).status).toBe(
			'standard-link',
		);
	});

	test('rejects traversal, absolute and encoded unsafe vault paths', () => {
		for (const path of ['../note', '/absolute', 'C:/absolute', 'a\\b', '%2e%2e%2fsecret', 'a\0b']) {
			expect(isSafeVaultRelativePath(path), path).toBe(false);
		}
		expect(isSafeVaultRelativePath('Notes/Example.md')).toBe(true);
		const wiki = convertObsidianWikiLink('https://example.test/note', undefined, {
			enabled: true,
			targets: new Map([['https://example.test/note', '../escape']]),
		});
		expect(wiki.status).toBe('standard-link');
		expect(wiki.diagnostics[0]?.code).toBe('obsidian-md/unsafe-wiki-link-target');
		const attachment = resolveObsidianAttachmentPath('../secret.png', {
			enabled: true,
			attachmentFolder: 'assets',
		});
		expect(attachment.status).toBe('original');
		expect(attachment.diagnostics[0]?.code).toBe('obsidian-md/unsafe-attachment-path');
	});
});
