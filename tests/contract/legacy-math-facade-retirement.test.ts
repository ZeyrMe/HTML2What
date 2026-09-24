import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';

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

describe('RFC-6201 legacy math facade retirement', () => {
	test('fail-closed: retired src/elements/math.ts, math.core.ts, math.full.ts no longer exist', () => {
		for (const name of ['math.ts', 'math.js', 'math.core.ts', 'math.core.js', 'math.full.ts', 'math.full.js']) {
			expect(existsSync(join(srcRoot, 'elements', name))).toBe(false);
		}
	});

	test('fail-closed: production src has zero references to the legacy facades or their symbols', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8')
				// strip block and line comments: historical prose may mention retired symbols
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');
			if (
				/math\s*\.\s*(core|full)/.test(text) ||
				/elements\/math['"]/.test(text) ||
				/from\s+['"]\.\/math(\.full|\.core)?['"]/.test(text) ||
				/\bcreateCleanMathEl\b/.test(text) ||
				/\bmathRules\b/.test(text)
			) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: no dangling build/test alias maps into the retired facades', () => {
		const configRoot = join(__dirname, '../..');
		for (const file of ['vitest.config.ts', 'package.json', 'tsconfig.json', 'tsconfig.node.json', 'tsconfig.tests.json']) {
			const full = join(configRoot, file);
			if (!existsSync(full)) continue;
			const text = readFileSync(full, 'utf8');
			expect(text.includes('elements/math'), `${file} references elements/math`).toBe(false);
		}
	});

	test('boundary: src/elements/math.base.ts remains the active module for its two production consumers', () => {
		expect(existsSync(join(srcRoot, 'elements/math.base.ts'))).toBe(true);
		const consumers = listSrcFiles(srcRoot).filter((file) => {
			if (file.endsWith(join('elements', 'math.base.ts'))) return false;
			return /elements\/math\.base|from\s+['"]\.\.\/(\.\.\/)?elements\/math\.base['"]/.test(
				readFileSync(file, 'utf8')
			);
		});
		expect(consumers.map((f) => f.slice(srcRoot.length + 1)).sort()).toEqual([
			'removals/small-images.ts',
			'stages/recover/math.ts'
		]);
	});
});
