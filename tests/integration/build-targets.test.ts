import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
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
			'dist/browser.js', 'dist/browser.js.map', 'dist/browser.d.ts',
			'dist/node.js', 'dist/node.js.map', 'dist/node.d.ts'
		]) {
			expect(existsSync(join(root, relativePath)), relativePath).toBe(true);
		}
	});

	test('type-checks a NodeNext consumer through the package exports', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'html2what-engine-build-targets-'));
		try {
			mkdirSync(join(scratch, 'node_modules'), { recursive: true });
			symlinkSync(root, join(scratch, 'node_modules', 'html2what-engine'), 'dir');
			writeFileSync(join(scratch, 'package.json'), JSON.stringify({ type: 'module' }));
			writeFileSync(join(scratch, 'index.ts'), [
				"import { read, exportDocument } from 'html2what-engine';",
				"import { read as browserRead } from 'html2what-engine/browser';",
				"import { read as nodeRead } from 'html2what-engine/node';",
				'read; exportDocument; browserRead; nodeRead;'
			].join('\n'));
			writeFileSync(join(scratch, 'tsconfig.json'), JSON.stringify({
				compilerOptions: { strict: true, module: 'NodeNext', moduleResolution: 'NodeNext', noEmit: true },
				include: ['index.ts']
			}));
			const result = run(join(root, 'node_modules', '.bin', 'tsc'), ['--project', 'tsconfig.json', '--pretty', 'false'], scratch);
			expect(result.status, result.stderr).toBe(0);
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});

	test('bundles the browser entry without Node-only dependencies', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'html2what-engine-browser-bundle-'));
		try {
			mkdirSync(join(scratch, 'node_modules'), { recursive: true });
			symlinkSync(root, join(scratch, 'node_modules', 'html2what-engine'), 'dir');
			writeFileSync(join(scratch, 'package.json'), JSON.stringify({ type: 'module' }));
			writeFileSync(join(scratch, 'entry.mjs'), "import { read, exportDocument } from 'html2what-engine/browser'; console.log(typeof read, typeof exportDocument);");
			writeFileSync(join(scratch, 'webpack.config.cjs'), `module.exports = { mode: 'production', target: 'web', entry: './entry.mjs', output: { path: ${JSON.stringify(scratch)}, filename: 'bundle.js' } };`);
			const result = run('npx', ['webpack', '--config', 'webpack.config.cjs', '--mode', 'production'], scratch);
			expect(result.status, result.stderr).toBe(0);
			const bundle = readFileSync(join(scratch, 'bundle.js'), 'utf8');
			expect(bundle).not.toMatch(/linkedom|node:fs|node:path|node:module/);
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});
});
