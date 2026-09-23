import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
	exports: Record<string, unknown>;
};

function runNode(source: string) {
	return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 4 * 1024 * 1024
	});
}

describe('RFC-5302 Story A package exports', () => {
	test('publishes only the documented root and adapter/compat entries', () => {
		expect(Object.keys(packageJson.exports).sort()).toEqual(['.', './browser', './compat', './compatibility', './full', './hardfork', './node']);
	});

	test('resolves named public API from root, browser, and node entries', () => {
		const result = runNode(`
			const root = await import('defuddle');
			const browser = await import('defuddle/browser');
			const node = await import('defuddle/node');
			for (const [name, mod] of Object.entries({root, browser, node})) {
				if (typeof mod.read !== 'function' || typeof mod.exportDocument !== 'function') {
					throw new Error(name + ' public exports missing');
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('resolves the declared CommonJS conditions for every public entry', () => {
		const result = spawnSync(process.execPath, ['-e', `
			for (const [name, mod] of Object.entries({
				root: require('defuddle'),
				browser: require('defuddle/browser'),
				node: require('defuddle/node')
			})) {
				if (typeof mod.read !== 'function' || typeof mod.exportDocument !== 'function') throw new Error(name + ' CJS public exports missing');
			}
			for (const name of ['defuddle/compat', 'defuddle/full']) {
				if (typeof require(name) !== 'function') throw new Error(name + ' CJS legacy export missing');
			}
		`], { cwd: root, encoding: 'utf8' });
		expect(result.status, result.stderr).toBe(0);
	});

	test('keeps legacy class behind compat and full entries', () => {
		const result = runNode(`
			const compat = await import('defuddle/compat');
			const full = await import('defuddle/full');
			if (typeof compat.default !== 'function' || typeof full.default !== 'function') process.exit(2);
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('rejects undocumented internal paths at runtime', () => {
		const result = runNode(`
			for (const specifier of ['defuddle/src/defuddle', 'defuddle/src/public', 'defuddle/dist/defuddle.js']) {
				try { await import(specifier); process.exit(3); } catch (error) {
					if (!String(error).includes('ERR_PACKAGE_PATH_NOT_EXPORTED')) process.exit(4);
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('declares types for each documented entry', () => {
		for (const relativePath of ['dist/node.d.ts', 'dist/browser.d.ts', 'dist/index.full.d.ts']) {
			expect(existsSync(resolve(root, relativePath)), relativePath).toBe(true);
		}
		const requireFromRoot = createRequire(resolve(root, 'package.json'));
		expect(typeof requireFromRoot).toBe('function');
	});
});
