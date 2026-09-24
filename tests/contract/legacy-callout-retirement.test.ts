import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { recoverCalloutFamily } from '../../src/stages/recover/callouts';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 P6.1 legacy callout algorithm retirement', () => {
	test('fail-closed: retired src/elements/callouts.ts no longer exists', () => {
		expect(existsSync(join(srcRoot, 'elements/callouts.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'elements/callouts.js'))).toBe(false);
	});

	test('fail-closed: production src has zero references to the legacy module or symbol', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8');
			if (/elements\/callouts/.test(text) || /standardizeCallouts/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('behavior: recoverCalloutFamily still standardizes GitHub markdown alerts', () => {
		const doc = parseDocument(
			'<html><body><main>' +
				'<div class="markdown-alert markdown-alert-note">' +
				'<p class="markdown-alert-title">Note</p>' +
				'<p>Body text</p>' +
				'</div>' +
				'</main></body></html>'
		);
		const root = doc.querySelector('main') as Element;
		const stats = recoverCalloutFamily(root, doc);
		expect(stats.processedCount).toBe(1);
		const callout = root.querySelector('[data-callout]');
		expect(callout).not.toBeNull();
		expect(callout?.getAttribute('data-callout')).toBe('note');
		expect(callout?.querySelector('.callout-title')).not.toBeNull();
		expect(callout?.querySelector('.callout-content')).not.toBeNull();
	});
});
