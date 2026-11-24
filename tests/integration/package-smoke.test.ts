import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');

function run(command: string, args: string[], cwd: string) {
	return spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

describe('RFC-5302 Story C package smoke', () => {
	test('installs the tarball and runs read to exportDocument end to end', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'html2what-engine-package-smoke-'));
		try {
			// Build the current sources privately: never pack a stale or concurrently
			// rebuilt shared dist directory.
			const packageRoot = join(scratch, 'package');
			mkdirSync(join(packageRoot, 'docs'), { recursive: true });
			for (const file of ['package.json', 'README.md', 'LICENSE', 'docs/attribution.md']) {
				cpSync(join(root, file), join(packageRoot, file));
			}
			const build = run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(root, 'tsconfig.node.json'), '--outDir', join(packageRoot, 'dist')], root);
			expect(build.status, build.stdout + build.stderr).toBe(0);
			const pack = run('npm', ['pack', '--ignore-scripts', '--pack-destination', scratch], packageRoot);
			expect(pack.status, pack.stderr).toBe(0);
			const filename = pack.stdout.trim().split('\n').at(-1) ?? '';
			expect(filename).toMatch(/^html2what-engine-.*\.tgz$/);

			const consumer = join(scratch, 'consumer');
			mkdirSync(consumer, { recursive: true });
			writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'smoke-consumer', private: true, type: 'module' }));
			const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version: string }> };
			const parserVersion = lock.packages['node_modules/linkedom']?.version;
			expect(parserVersion).toBeDefined();
			const install = run('npm', [
				'install', join(scratch, filename), `linkedom@${parserVersion}`, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'
			], consumer);
			const script = [
				"const { read, exportDocument } = await import('html2what-engine');",
				"const result = await read('<article><h1>Smoke</h1><p>Body</p></article>', { url: 'https://example.test/smoke' });",
				"if (result.status !== 'success') throw new Error(result.error.code);",
				"const output = exportDocument(result.profile, { format: 'gfm' });",
				"if (output.status === 'failure' || !output.output.includes('Body')) throw new Error('export failed');",
				"if (!result.profile.metadata.claims.some((claim) => claim.key === 'title' && claim.value === 'Smoke')) throw new Error('title missing');",
				"const browser = await import('html2what-engine/browser');",
				"const { parseHTML } = await import('linkedom');",
				"const browserResult = await browser.read('<article><h1>Smoke</h1><p>Body</p></article>', { url: 'https://example.test/smoke', parseHtml: source => parseHTML(source).document });",
				"if (browserResult.status !== 'success') throw new Error('browser adapter failed');"
			].join('\n');
			writeFileSync(join(consumer, 'smoke.mjs'), script);
			expect(install.status, install.stderr).toBe(0);
			const execute = run(process.execPath, ['smoke.mjs'], consumer);
			expect(execute.status, execute.stderr).toBe(0);
			writeFileSync(join(consumer, 'page.html'), `<article id="chosen"><p>${'Selected CLI article content. '.repeat(50)}</p><p class="promotion">Unwanted promotion.</p></article>`);
			writeFileSync(join(consumer, 'rules.json'), JSON.stringify([{ id: 'smoke.article', match: { hostnames: ['cli.invalid'] }, content: ['#chosen'], remove: ['.promotion'] }]));
			const cli = run(join(consumer, 'node_modules/.bin/html2what'), ['parse', 'page.html', '--rules', 'rules.json', '--markdown'], consumer);
			expect(cli.status, cli.stderr).toBe(0);
			expect(cli.stdout).toContain('Selected CLI article');
			expect(cli.stdout).not.toContain('Unwanted promotion');
			expect(existsSync(join(consumer, 'node_modules', 'html2what-engine', 'docs', 'attribution.md'))).toBe(true);

			const listing = run('tar', ['-tzf', join(scratch, filename)], scratch);
			expect(listing.status, listing.stderr).toBe(0);
			const files = listing.stdout.split('\n').filter(Boolean).map((entry) => entry.replace(/^package\//, ''));
			expect(files).toContain('docs/attribution.md');
			expect(files.some((entry) => /^(tests|fixtures|src|chrome|storage)(\/|$)/.test(entry))).toBe(false);
			const packageJson = JSON.parse(readFileSync(join(consumer, 'node_modules', 'html2what-engine', 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
			expect(Object.keys(packageJson.exports).sort()).toEqual(['.', './browser', './node']);
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});
});
