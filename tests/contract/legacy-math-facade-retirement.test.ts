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
				/\bmathRules\b/.test(text) ||
				/elements\/math\.base/.test(text)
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

	test('fail-closed: retired src/elements/math.base.ts no longer exists and has zero production references', () => {
		for (const name of ['math.base.ts', 'math.base.js']) {
			expect(existsSync(join(srcRoot, 'elements', name)), `${name} must be deleted`).toBe(false);
		}

		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8')
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');
			if (/elements\/math\.base|from\s+['"].*math\.base['"]/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: raw LaTeX wrapping lives in the recover stage and small-images owns its LaTeX alt heuristic', () => {
		// Raw delimiter wrapping migrated verbatim into the recover stage.
		expect(existsSync(join(srcRoot, 'stages/recover/raw-latex.ts'))).toBe(true);
		const recoverMath = readFileSync(join(srcRoot, 'stages/recover/math.ts'), 'utf8');
		expect(recoverMath.includes("from './raw-latex'")).toBe(true);
		expect(recoverMath.includes('math.base')).toBe(false);

		// Small-image removal keeps skipping math/equation images via a
		// removal-local regex, not an import from the deleted module.
		const smallImages = readFileSync(join(srcRoot, 'stages/filter/small-images.ts'), 'utf8');
		expect(smallImages.includes('math.base')).toBe(true); // only in the historical prose comment
		const smallImagesCode = smallImages
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(smallImagesCode.includes('math.base')).toBe(false);
		expect(/const LOOKS_LIKE_LATEX_RE\s*=\s*\/\\\\\[a-zA-Z\]\{2,\}\//.test(smallImages)).toBe(true);
	});
});
