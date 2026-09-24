import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { StageHost } from '../../src/stages/ports';
import { normalizeContent, normalizeExtractorOutput } from '../../src/stages/normalize/pipeline';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const pipelinePath = `${repoRoot}/src/stages/normalize/pipeline.ts`;
const legacyStandardizePath = `${repoRoot}/src/standardize.ts`;

// Compile-time lock: StageHost must expose a normalizeContent capability with
// the historical standardizeContent parameter semantics (RFC-6201 Story D
// rename; no compatibility alias keeps the old name).
type HostNormalize = StageHost['normalizeContent'];
type MatchesPipelineSignature = HostNormalize extends (
	element: Element,
	metadata: { readonly title: string },
	doc: Document,
	debug?: boolean,
	subProfile?: Record<string, number>
) => void
	? true
	: never;
const _signatureLock: MatchesPipelineSignature = true;
void _signatureLock;

describe('RFC-6201 Story D — normalize pipeline orchestration boundary', () => {
	test('fail-closed: the legacy src/standardize.ts orchestration shell no longer exists', () => {
		expect(existsSync(legacyStandardizePath)).toBe(false);
	});

	test('fail-closed: no production source references the deleted standardize module', () => {
		// Scan every production source file for any module specifier or path
		// that would resurrect the deleted shell.
		const scan = (dir: string): string[] => {
			const out: string[] = [];
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = `${dir}/${entry.name}`;
				if (entry.isDirectory()) out.push(...scan(full));
				else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
					const text = readFileSync(full, 'utf8');
					if (/from\s+'(\.\.?\/)+standardize'/.test(text)) {
						out.push(full);
					}
				}
			}
			return out;
		};
		expect(scan(`${repoRoot}/src`)).toEqual([]);
	});

	test('ownership: normalize/pipeline exports the two orchestration functions', () => {
		expect(typeof normalizeContent).toBe('function');
		expect(typeof normalizeExtractorOutput).toBe('function');
		const source = readFileSync(pipelinePath, 'utf8');
		expect(source).toContain('export function normalizeContent');
		expect(source).toContain('export function normalizeExtractorOutput');
		// No compatibility alias for the old names.
		expect(source).not.toMatch(/standardizeContent/);
		expect(source).not.toMatch(/standardizeExtractorOutput/);
	});

	test('fail-closed: the pipeline depends only inward (normalize siblings + utils)', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(match => match[1]);
		expect(specifiers.length).toBeGreaterThan(0);
		for (const specifier of specifiers as string[]) {
			expect(specifier.startsWith('./') || specifier === '../../utils', `outward import ${specifier}`).toBe(true);
		}
	});

	test('fail-closed: normalize stage routes through host.normalizeContent with profileStep name normalizeContent', () => {
		const source = readFileSync(portsPath, 'utf8');
		expect(source).toContain('host.normalizeContent(');
		expect(source).toContain("input.profileStep('normalizeContent'");
		expect(source).not.toContain('host.standardizeContent');
		expect(source).not.toContain("profileStep('standardizeContent'");
		expect(source).not.toMatch(/from\s+'\.\.\/standardize'/);
	});

	test('behavior: normalizeContent runs the steps in the locked order (non-debug)', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		const expected = [
			'standardizeDropCaps',
			'standardizeSpaces',
			'removeHtmlComments',
			'standardizeHeadings',
			'standardizeElements',
			'resolveSvgColors',
			'replaceCustomElements',
			'convertDataAsSpans',
			'convertBlockSpans',
			'unwrapLayoutTables',
			'flattenWrapperElements[1]',
			'removePermalinkAnchors',
			'stripUnwantedAttributes',
			'unwrapBareSpans',
			'unwrapSpecialLinks',
			'removeObsoleteElements',
			'removeEmptyElements',
			'removeTrailingHeadings',
			'removeOrphanedDividers[1]',
			'flattenWrapperElements[2]',
			'removeOrphanedDividers[2]',
			'stripExtraBrElements',
			'removeEmptyLines'
		];
		const positions = expected.map(name => source.indexOf(`step('${name}'`));
		for (const [index, position] of positions.entries()) {
			expect(position, `missing step ${expected[index]}`).toBeGreaterThanOrEqual(0);
			if (index > 0) {
				expect(position, `${expected[index]} must come after ${expected[index - 1]}`).toBeGreaterThan(positions[index - 1]!);
			}
		}
	});

	test('behavior: normalizeExtractorOutput strips extractor attributes, skips empty removal in debug', () => {
		const document = parseDocument(
			'<body><div id="x"><p style="margin:0">a</p><div><br></div></div></body>'
		);
		const root = document.getElementById('x')!;
		normalizeExtractorOutput(root, false);
		expect(root.querySelector('p')!.getAttribute('style')).toBeNull();
		expect(root.querySelector('div > div')).toBeNull();

		const debugDoc = parseDocument(
			'<body><div id="y"><div><br></div></div></body>'
		);
		const debugRoot = debugDoc.getElementById('y')!;
		normalizeExtractorOutput(debugRoot, true);
		// Debug mode keeps empty spacers inspectable.
		expect(debugRoot.querySelector('div > div')).not.toBeNull();
	});
});
