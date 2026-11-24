// Measure complete consumer bundles, including reachable modules and lazy chunks.
// Node leaves the optional host parser external; browser includes all dependencies.
import { gzipSync } from 'node:zlib';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webpack from 'webpack';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const budgets = { node: 260, browser: 260 }; // KiB gzip, summed across emitted JS assets.
const scratch = mkdtempSync(path.join(tmpdir(), 'html2what-size-'));

async function bundle(entry) {
	const output = path.join(scratch, entry);
	const compiler = webpack({
		mode: 'production',
		context: root,
		target: entry === 'node' ? 'node20' : 'web',
		entry: path.join(root, 'dist', `${entry}.js`),
		devtool: false,
		externals: entry === 'node' ? { linkedom: 'commonjs linkedom' } : {},
		output: { path: output, filename: 'main.js', library: { type: 'commonjs2' } },
	});
	try {
		await new Promise((resolve, reject) => compiler.run((error, stats) => {
			if (error) reject(error);
			else if (!stats || stats.hasErrors()) reject(new Error(stats?.toString({ all: false, errors: true }) ?? 'No bundle statistics'));
			else resolve();
		}));
		return readdirSync(output).filter(file => file.endsWith('.js'))
			.reduce((bytes, file) => bytes + gzipSync(readFileSync(path.join(output, file))).length, 0) / 1024;
	} finally {
		await new Promise((resolve, reject) => compiler.close(error => error ? reject(error) : resolve()));
	}
}

try {
	let failed = false;
	for (const [entry, budget] of Object.entries(budgets)) {
		const size = await bundle(entry);
		const ok = size <= budget;
		failed ||= !ok;
		console.log(`${ok ? '✓' : '✗'} ${entry} consumer bundle: ${size.toFixed(1)} KiB gzip / ${budget} KiB [${ok ? 'ok' : 'OVER'}]${entry === 'node' ? ' (optional linkedom external)' : ''}`);
	}
	if (failed) throw new Error('Bundle size budget exceeded. Reduce size or deliberately revise scripts/check-bundle-size.mjs.');
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
