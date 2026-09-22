import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');

function run(command: string, args: string[], cwd: string) {
	return spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
}

describe('RFC-5302 Story B build targets', () => {
	test('emits runtime, declaration, and source-map artifacts for approved entries', () => {
		for (const relativePath of [
			'dist/index.js', 'dist/index.js.map', 'dist/index.d.ts',
			'dist/browser.js', 'dist/browser.js.map', 'dist/browser.d.ts',
			'dist/node.js', 'dist/node.js.map', 'dist/node.d.ts',
			'dist/index.full.js', 'dist/index.full.js.map', 'dist/index.full.d.ts'
		]) {
			expect(existsSync(join(root, relativePath)), relativePath).toBe(true);
		}
	});

	test('type-checks a NodeNext consumer through the package exports', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'defuddle-build-targets-'));
		mkdirSync(join(scratch, 'node_modules'), { recursive: true });
		symlinkSync(root, join(scratch, 'node_modules', 'defuddle'), 'dir');
		writeFileSync(join(scratch, 'package.json'), JSON.stringify({ type: 'module' }));
		writeFileSync(join(scratch, 'index.ts'), [
			"import { read, exportDocument } from 'defuddle';",
			"import { read as browserRead } from 'defuddle/browser';",
			"import { read as nodeRead } from 'defuddle/node';",
			'read; exportDocument; browserRead; nodeRead;'
		].join('\n'));
		writeFileSync(join(scratch, 'tsconfig.json'), JSON.stringify({
			compilerOptions: { strict: true, module: 'NodeNext', moduleResolution: 'NodeNext', noEmit: true },
			include: ['index.ts']
		}));
		const result = run(join(root, 'node_modules', '.bin', 'tsc'), ['--project', 'tsconfig.json', '--pretty', 'false'], scratch);
		expect(result.status, result.stderr).toBe(0);
	});

	test('bundles the browser entry without Node-only dependencies', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'defuddle-browser-bundle-'));
		mkdirSync(join(scratch, 'node_modules'), { recursive: true });
		symlinkSync(root, join(scratch, 'node_modules', 'defuddle'), 'dir');
		writeFileSync(join(scratch, 'package.json'), JSON.stringify({ type: 'module' }));
		writeFileSync(join(scratch, 'entry.mjs'), "import { read, exportDocument } from 'defuddle/browser'; console.log(typeof read, typeof exportDocument);");
		writeFileSync(join(scratch, 'webpack.config.cjs'), `module.exports = { mode: 'production', target: 'web', entry: './entry.mjs', output: { path: ${JSON.stringify(scratch)}, filename: 'bundle.js' } };`);
		const result = run('npx', ['webpack', '--config', 'webpack.config.cjs', '--mode', 'production'], scratch);
		expect(result.status, result.stderr).toBe(0);
		const bundle = readFileSync(join(scratch, 'bundle.js'), 'utf8');
		expect(bundle).not.toMatch(/linkedom|node:fs|node:path|node:module/);
	});
});
