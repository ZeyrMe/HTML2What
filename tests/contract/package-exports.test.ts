import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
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

describe('RFC-6101 Story B package exports', () => {
	test('publishes only the documented hard-fork entries', () => {
		expect(Object.keys(packageJson.exports).sort()).toEqual([
			'.', './browser', './node'
		]);
	});

	describe('RFC-6201 Story D batch 3 legacy facade removal', () => {
		function listSources(dir: string): string[] {
			const files: string[] = [];
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) files.push(...listSources(full));
				else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(full);
			}
			return files;
		}

		test('src/defuddle.ts is deleted from production', () => {
			expect(existsSync(resolve(root, 'src/defuddle.ts')), 'src/defuddle.ts must not exist').toBe(false);
		});

		test('no production source imports the legacy defuddle facade', () => {
			const violations: string[] = [];
			for (const file of listSources(resolve(root, 'src'))) {
				const source = readFileSync(file, 'utf8');
				if (/from\s+['"][./]*defuddle['"]/.test(source) || /import\s+['"][./]*defuddle['"]/.test(source)) {
					violations.push(`${file} imports the legacy defuddle facade`);
				}
			}
			expect(violations).toEqual([]);
		});

		test('the facade import pattern actually rejects a forbidden import (self-check)', () => {
			expect(/from\s+['"][./]*defuddle['"]/.test("import { Defuddle } from '../defuddle';")).toBe(true);
		});

		test('the built package no longer ships the legacy facade modules', () => {
			expect(existsSync(resolve(root, 'dist/defuddle.js')), 'dist/defuddle.js must be gone').toBe(false);
			expect(existsSync(resolve(root, 'dist/defuddle.d.ts')), 'dist/defuddle.d.ts must be gone').toBe(false);
		});
	});

	test('resolves named hard-fork API from root, browser, and node entries', () => {
		const result = runNode(`
			const entries = {
				root: await import('html2what-engine'),
				browser: await import('html2what-engine/browser'),
				node: await import('html2what-engine/node')
			};
			for (const [name, mod] of Object.entries(entries)) {
				if (typeof mod.read !== 'function' || typeof mod.exportDocument !== 'function') {
					throw new Error(name + ' hard-fork exports missing');
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('public entries export no legacy identifiers', () => {
		const result = runNode(`
			const entries = {
				root: await import('html2what-engine'),
				browser: await import('html2what-engine/browser'),
				node: await import('html2what-engine/node')
			};
			for (const [name, mod] of Object.entries(entries)) {
				// CJS interop attaches a synthetic default (the namespace itself);
				// it must never be a callable class and must carry no legacy keys.
				if (typeof mod.default === 'function') throw new Error(name + ' still has a callable default export');
				for (const legacy of ['Defuddle', 'DefuddleClass', 'DefuddleResponse', 'DefuddleOptions', 'DefuddleMetadata', 'createMarkdownContent', 'loadRulePackage']) {
					if (mod[legacy] !== undefined || (mod.default && mod.default[legacy] !== undefined)) throw new Error(name + ' exports legacy identifier ' + legacy);
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('rejects the removed compat, full, and hardfork entries at runtime', () => {
		const result = runNode(`
			for (const specifier of ['html2what-engine/compat', 'html2what-engine/full', 'html2what-engine/hardfork']) {
				try { await import(specifier); process.exit(3); } catch (error) {
					if (!String(error).includes('ERR_PACKAGE_PATH_NOT_EXPORTED')) process.exit(4);
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('resolves the declared CommonJS conditions for every public entry', () => {
		const result = spawnSync(process.execPath, ['-e', `
			for (const name of ['html2what-engine', 'html2what-engine/browser', 'html2what-engine/node']) {
				const mod = require(name);
				if (typeof mod.read !== 'function' || typeof mod.exportDocument !== 'function') throw new Error(name + ' CJS hard-fork exports missing');
			}
		`], { cwd: root, encoding: 'utf8' });
		expect(result.status, result.stderr).toBe(0);
	});

	test('rejects undocumented internal paths at runtime', () => {
		const result = runNode(`
			for (const specifier of ['html2what-engine/src/defuddle', 'html2what-engine/src/public', 'html2what-engine/src/hard-fork', 'html2what-engine/src/api', 'html2what-engine/src/index', 'html2what-engine/dist/defuddle.js']) {
				try { await import(specifier); process.exit(3); } catch (error) {
					if (!String(error).includes('ERR_PACKAGE_PATH_NOT_EXPORTED')) process.exit(4);
				}
			}
		`);
		expect(result.status, result.stderr).toBe(0);
	});

	test('declares types for each documented entry', () => {
		for (const relativePath of ['dist/node.d.ts', 'dist/browser.d.ts']) {
			expect(existsSync(resolve(root, relativePath)), relativePath).toBe(true);
		}
		expect(existsSync(resolve(root, 'dist/index.d.ts')), 'compat declaration must be gone').toBe(false);
		expect(existsSync(resolve(root, 'dist/index.full.d.ts')), 'full declaration must be gone').toBe(false);
		const requireFromRoot = createRequire(resolve(root, 'package.json'));
		expect(typeof requireFromRoot).toBe('function');
	});
});
