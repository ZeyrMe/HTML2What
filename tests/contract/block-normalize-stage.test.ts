import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { blockRules } from '../../src/stages/normalize/blocks';
import { normalizeContent } from '../../src/stages/normalize/stage';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

// The role-based block/list selectors that must now live only in the
// normalize-stage module.
const BLOCK_SELECTORS = [
	'div[data-testid^="paragraph"]',
	'div[role="paragraph"]',
	'div[role="list"]',
	'div[role="listitem"]'
];

function standardize(html: string): string {
	const document = parseDocument(`<body><div id="block-root">${html}</div></body>`);
	const root = document.getElementById('block-root')!;
	normalizeContent(root, { title: 'test' }, document, false);
	return root.innerHTML;
}

describe('RFC-6201 Story C — block/list normalize-stage contract', () => {
	test('fail-closed: role block transforms use local child traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/blocks.ts'), 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('fail-closed: normalize/stage.ts no longer defines the block/list selectors or rules', () => {
		const source = readFileSync(standardizePath, 'utf8');
		for (const selector of BLOCK_SELECTORS) {
			expect(source, `normalize/stage.ts still contains `).not.toContain(selector);
		}
		const elementsSource = readFileSync(join(srcRoot, 'stages/normalize/elements.ts'), 'utf8');
		expect(elementsSource).toContain("from './blocks'");
		expect(elementsSource).toContain('...blockRules');
	});

	test('fail-closed: role-based block/list selectors live only in the normalize-stage module', () => {
		const owners: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
				const text = readFileSync(file, 'utf8');
			if (BLOCK_SELECTORS.some(selector => text.includes(selector))) {
				// Footnote detection consumes `div[role="listitem"]` as an input
				// selector; ownership of the standardization rules must stay in blocks.ts.
				owners.push(file);
			}
		}
		expect(owners.every(file => file.startsWith(join(srcRoot, 'stages/normalize')))).toBe(true);
		expect(owners).toContain(join(srcRoot, 'stages/normalize/blocks.ts'));
		expect(owners).not.toContain(standardizePath);
	});

	test('fail-closed: blockRules exports exactly the three migrated rules in order', () => {
		expect(blockRules.map(rule => rule.selector)).toEqual([
			'div[data-testid^="paragraph"], div[role="paragraph"]',
			'div[role="list"]',
			'div[role="listitem"]'
		]);
	});

	test('behavior: role paragraph divs convert to <p>', () => {
		const out = standardize(
			'<div><div role="paragraph">First para</div><div data-testid="paragraph-2">Second para</div></div>'
		);
		// `role` is an allowed attribute and survives; `data-testid` is stripped.
		expect(out).toContain('<p role="paragraph">First para</p>');
		expect(out).toContain('<p>Second para</p>');
		expect(out).not.toContain('data-testid');
	});

	test('behavior: role list converts to <ul>', () => {
		const out = standardize(
			'<div><div role="list">' +
			'<div role="listitem"><div class="label">•</div><div class="content">Alpha</div></div>' +
			'<div role="listitem"><div class="label">•</div><div class="content">Beta</div></div>' +
			'</div></div>'
		);
		expect(out).toContain('<ul>');
		expect(out).toContain('<li>Alpha</li>');
		expect(out).toContain('<li>Beta</li>');
	});

	test('behavior: numeric label converts the role list to <ol>', () => {
		const out = standardize(
			'<div><div role="list">' +
			'<div role="listitem"><div class="label">1)</div><div class="content">One</div></div>' +
			'<div role="listitem"><div class="label">2)</div><div class="content">Two</div></div>' +
			'</div></div>'
		);
		expect(out).toContain('<ol>');
		expect(out).toContain('<li>One</li>');
		expect(out).toContain('<li>Two</li>');
	});

	test('behavior: list label and content matching use exact class tokens', () => {
		const out = standardize(
			'<div><div role="list"><div role="listitem">' +
			'<div class="not-label">1)</div><div class="content">Alpha</div>' +
			'</div></div></div>' +
			'<div><div role="list"><div role="listitem">' +
			'<div class="label">•</div><div class="not-content">Ghost</div>' +
			'</div></div></div>',
		);
		expect(out).toContain('<ul>');
		expect(out).not.toContain('<ol>');
		expect(out).toContain('Alpha');
		expect(out).not.toContain('Ghost');
	});

	test('behavior: nested role lists convert recursively with per-level ordering', () => {
		const out = standardize(
			'<div><div role="list">' +
			'<div role="listitem"><div class="label">1)</div><div class="content">Outer' +
			'<div role="list">' +
			'<div role="listitem"><div class="label">•</div><div class="content">Inner A</div></div>' +
			'</div></div></div>' +
			'</div></div></div>'
		);
		expect(out).toContain('<ol>');
		expect(out).toContain('<ul>');
		// nested list ends up inside the outer <li>
		const olIndex = out.indexOf('<ol>');
		const ulIndex = out.indexOf('<ul>');
		expect(ulIndex).toBeGreaterThan(olIndex);
		expect(out).toContain('<li>Inner A</li>');
		expect(out).toContain('Outer');
	});

	test('behavior: standalone role listitem with .content unwraps to its content, inner paragraphs convert', () => {
		// A listitem whose parent list was already rewritten: the outer list rule
		// handles it; this exercises the standalone listitem rule on a root-level item.
		const out = standardize(
			'<div><div role="listitem"><div class="label">•</div>' +
			'<div class="content"><div role="paragraph">Solo</div></div></div></div>'
		);
		// The list rule runs before the listitem rule and rewrites this structure
		// into a <ul><li>… already; assert no role markup survives either way.
		expect(out).not.toContain('div role=');
		expect(out).toContain('<p role="paragraph">Solo</p>');
	});
});
