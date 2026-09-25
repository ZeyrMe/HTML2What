import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverCalloutFamily } from '../../src/stages/recover/callouts';
import { parseDocument } from '../helpers';

const calloutPath = join(__dirname, '../../src/stages/recover/callouts.ts');

describe('RFC-6201 Story C - callout recover local traversal contract', () => {
	test('fail-closed: callout recovery does not use whole-tree selector scans', () => {
		const source = readFileSync(calloutPath, 'utf8');
		const executableSource = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
		expect(source).toContain('function descendantElements');
		expect(source).toContain('childNodes');
		expect(executableSource).not.toMatch(/\.\s*querySelectorAll\s*\(/);
		expect(executableSource).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('processes a callout when the selected root is the candidate', () => {
		const document = parseDocument(
			'<main><div class="markdown-alert markdown-alert-warning">' +
				'<p class="markdown-alert-title">Warning</p><p>Body</p></div></main>',
		);
		const root = document.querySelector('div')!;
		const parent = root.parentElement!;
		const stats = recoverCalloutFamily(root, document);

		expect(stats.processedCount).toBe(1);
		expect(parent.querySelector('[data-callout="warning"]')).not.toBeNull();
	});

	test('walks sibling descendants in document order and skips protected containers', () => {
		const document = parseDocument(
			'<main><section>' +
				'<div class="markdown-alert markdown-alert-note"><p class="markdown-alert-title">Note</p><p>One</p></div>' +
				'<div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title">Tip</p><p>Two</p></div>' +
				'</section><pre><div class="markdown-alert markdown-alert-danger"><p>Code</p></div></pre></main>',
		);
		const root = document.querySelector('main')!;
		const stats = recoverCalloutFamily(root, document);

		expect(stats.processedCount).toBe(2);
		expect(Array.from(root.querySelectorAll('[data-callout]')).map(node => node.getAttribute('data-callout')))
			.toEqual(['note', 'tip']);
		expect(root.querySelector('pre [data-callout]')).toBeNull();
	});

	test('skips candidates under every protected ancestor container', () => {
		const document = parseDocument(
			'<main>' +
				'<template><div class="markdown-alert markdown-alert-note"><p>Template</p></div></template>' +
				'<pre><code><div class="markdown-alert markdown-alert-tip"><p>Code</p></div></code></pre>' +
				'<section><div class="markdown-alert markdown-alert-warning"><p>Visible</p></div></section>' +
			'</main>',
		);
		const root = document.querySelector('main')!;
		const stats = recoverCalloutFamily(root, document);

		expect(stats.processedCount).toBe(1);
		expect(root.querySelector('[data-callout="warning"]')).not.toBeNull();
		expect(root.querySelector('template [data-callout]')).toBeNull();
		expect(root.querySelector('pre [data-callout]')).toBeNull();
	});

	test('remains idempotent after local callout recovery', () => {
		const document = parseDocument(
			'<main><div class="markdown-alert markdown-alert-note"><p class="markdown-alert-title">Note</p><p>Body</p></div></main>',
		);
		const root = document.querySelector('main')!;
		recoverCalloutFamily(root, document);
		const before = root.innerHTML;
		const second = recoverCalloutFamily(root, document);

		expect(second.processedCount).toBe(0);
		expect(root.innerHTML).toBe(before);
	});
});
