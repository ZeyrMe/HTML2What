import { describe, expect, test } from 'vitest';
import {
	createDocumentNode,
	createLinkNode,
	createNodeId,
	createParagraphNode,
	createTextNode
} from '../../src/profile/nodes';
import { createDocumentProfile } from '../../src/profile/document';
import { validateExporterProfile } from '../../src/profile/validation/exporter';
import { HtmlProfileExporter } from '../../src/exporters/html/exporter';
import { PlainTextProfileExporter } from '../../src/exporters/plain-text/exporter';
import {
	BUILT_IN_EXPORTER_REGISTRY,
	runRegisteredExporter
} from '../../src/exporters/registry';
import { validatedProfile } from '../helpers/profile-fixtures';

let nextId = 200;
function nodeId() {
	const result = createNodeId(`n${nextId++}`);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

function profileWithMetadata() {
	const content = createDocumentNode(nodeId(), [
		createParagraphNode(nodeId(), [
			createTextNode(nodeId(), 'See '),
			createLinkNode(nodeId(), 'https://example.test/?a=1&b=2', [createTextNode(nodeId(), 'source')])
		])
	]);
	return validatedProfile(content);
}

describe('RFC-5204 Story C HTML and Plain Text exporters', () => {
	test('supports fragment/document HTML modes and keeps metadata in head only', () => {
		const content = createDocumentNode(nodeId(), [
			createParagraphNode(nodeId(), [createTextNode(nodeId(), '<safe>')])
		]);
		const base = createDocumentProfile({
			claims: [
				{ key: 'title', value: '<Title>', source: 'test', confidence: 1 },
				{ key: 'author', value: 'A & B', source: 'test', confidence: 1 },
				{ key: 'site', value: 'ignored.example', source: 'test', confidence: 1 }
			]
		}, content);
		const validation = validateExporterProfile(base);
		if (validation.status === 'failure') throw new Error(validation.issues.map(issue => issue.message).join('\n'));
		const withMetadata = validation.profile;
		const exporter = new HtmlProfileExporter();

		const fragment = exporter.export(withMetadata, 'html');
		expect(fragment.status).toBe('success');
		if (fragment.status !== 'success') return;
		expect(fragment.output).toContain('&lt;safe&gt;');
		expect(fragment.output).not.toContain('<html>');

		const document = exporter.export(withMetadata, 'html', {
			formats: { html: { mode: 'document', includeMetadata: true } }
		});
		expect(document.status).toBe('success');
		if (document.status !== 'success') return;
		expect(document.output).toContain('<!DOCTYPE html><html><head>');
		expect(document.output).toContain('<title>&lt;Title&gt;</title>');
		expect(document.output).toContain('<meta name="author" content="A &amp; B">');
		expect(document.output).not.toContain('ignored.example');
		expect(document.output).toContain('<body>');

		const boundary = exporter.export(withMetadata, 'html', {
			formats: { html: { includeMetadata: true } }
		});
		expect(boundary.status).toBe('success');
		if (boundary.status !== 'success') return;
		expect(boundary.diagnostics).toContainEqual({
			code: 'html/metadata-requires-document-mode',
			path: ''
		});
	});

	test('renders plain text with opt-in URLs and registry routes all built-ins', () => {
		const profile = profileWithMetadata();
		const plain = new PlainTextProfileExporter().export(profile, 'plain', {
			formats: { plain: { includeLinkUrls: true } }
		});
		expect(plain.status).toBe('success');
		if (plain.status !== 'success') return;
		expect(plain.mediaType).toBe('text/plain');
		expect(plain.output).toContain('source (https://example.test/?a=1&b=2)');
		expect(plain.output.endsWith('\n')).toBe(true);

		expect(BUILT_IN_EXPORTER_REGISTRY.formats).toEqual([
			'commonmark', 'gfm', 'html', 'markdown', 'obsidian', 'plain'
		]);
		for (const format of BUILT_IN_EXPORTER_REGISTRY.formats) {
			const result = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, profile, format);
			expect(result.status).not.toBe('failure');
		}
	});
});
