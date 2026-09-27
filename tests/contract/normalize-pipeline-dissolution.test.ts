import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const repoRoot = join(__dirname, '../..');
const srcRoot = join(repoRoot, 'src');
const stagePath = join(srcRoot, 'stages/normalize/stage.ts');
const deletedPipelinePath = join(srcRoot, 'stages/normalize/pipeline.ts');
const deletedFacadePath = join(srcRoot, 'stages/normalize/index.ts');

function productionFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...productionFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) files.push(full);
	}
	return files;
}

describe('RFC-6201 Story C — normalize pipeline dissolution', () => {
	test('fail-closed: the legacy normalize pipeline file is deleted', () => {
		expect(existsSync(deletedPipelinePath)).toBe(false);
	});

	test('fail-closed: the legacy normalize facade is deleted', () => {
		expect(existsSync(deletedFacadePath)).toBe(false);
	});

	test('fail-closed: production has no normalize/pipeline path or import', () => {
		const offenders = productionFiles(srcRoot).filter((file) => {
			const source = readFileSync(file, 'utf8');
			if (source.includes('normalize/pipeline')) return true;
			if (source.includes("stages/normalize'") || source.includes('stages/normalize"')) return true;
			// A sibling './pipeline' import is only a violation inside the
			// normalize stage (whose pipeline module was deleted); the filter
			// stage owns a real ./pipeline module.
			return source.includes("'./pipeline'") && file.includes(join('stages', 'normalize'));
		});
		expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
	});

	test('fail-closed: normalizeContent has one stage-owned implementation', () => {
		const stageSource = readFileSync(stagePath, 'utf8');
		expect(stageSource.match(/export function normalizeContent\s*\(/g)).toHaveLength(1);
		expect(stageSource).not.toContain('normalizeContent =');
		expect(stageSource).not.toContain('export { normalizeContent }');
	});

	test('fail-closed: stage does not reintroduce legacy orchestration aliases', () => {
		const source = readFileSync(stagePath, 'utf8');
		expect(source).not.toMatch(/export\s+(?:function|const)\s+standardizeContent/);
		expect(source).not.toMatch(/export\s+(?:function|const)\s+standardizeExtractorOutput/);
		expect(source).not.toContain("from './pipeline'");
	});

	test('stage-owned normalizeContent keeps the canonical entry sequence', () => {
		const source = readFileSync(stagePath, 'utf8');
		const steps = [
			'standardizeDropCaps',
			'normalizeSpaces',
			'removeHtmlComments',
			'standardizeHeadings',
			'normalizeElements',
			'standardizeTables',
			'resolveSvgColors',
			'replaceCustomElements',
			'flattenWrapperElements[1]',
			'unwrapSpecialLinks',
			'removeObsoleteElements',
			'removeEmptyElements',
			'flattenWrapperElements[2]',
			'removeEmptyLines'
		];
		const positions = steps.map((step) => source.indexOf(`step('${step}'`));
		for (const [index, position] of positions.entries()) {
			expect(position, `missing normalize step ${steps[index]}`).toBeGreaterThanOrEqual(0);
			if (index > 0) expect(position).toBeGreaterThan(positions[index - 1]!);
		}
	});
});
