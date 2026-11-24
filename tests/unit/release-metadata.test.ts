import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const metadataScript = resolve(root, 'scripts/release/check-metadata.mjs');
const packScript = resolve(root, 'scripts/release/check-pack.mjs');

function runNode(script: string, args: readonly string[] = []) {
	return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
}

describe('RFC-5304 Story A release metadata gate', () => {
	test('emits a deterministic passing metadata report for package and lockfile', () => {
		const first = runNode(metadataScript);
		const second = runNode(metadataScript);
		expect(first.status).toBe(0);
		expect(second.status).toBe(0);
		expect(first.stderr).toContain('release metadata gate passed');
		expect(first.stdout).toBe(second.stdout);
		const report = JSON.parse(first.stdout) as {
			ok: boolean;
			story: string;
			package: { name: string; version: string; license: string };
			productionDependencyCount: number;
			checks: readonly { id: string; status: string }[];
		};
		expect(report).toMatchObject({
			ok: true,
			story: 'RFC-5304/Story-A',
			package: { name: 'html2what-engine', version: '0.19.4', license: 'MIT' },
		productionDependencyCount: 19,
		});
		expect(report.checks.every(check => check.status === 'pass')).toBe(true);
	});

	test('generates an SPDX report containing production dependencies only', () => {
		execFileSync(process.execPath, [metadataScript, '--write'], { cwd: root, stdio: 'ignore' });
		const sbom = JSON.parse(readFileSync(resolve(root, 'docs/generated/release/sbom.json'), 'utf8')) as {
			spdxVersion: string;
			packages: readonly { name: string; downloadLocation: string }[];
		};
		const dependencies = JSON.parse(readFileSync(resolve(root, 'docs/generated/release/dependencies.json'), 'utf8')) as {
			dependencyCount: number;
			dependencies: readonly { name: string; allowed: boolean }[];
		};
		expect(sbom.spdxVersion).toBe('SPDX-2.3');
		expect(sbom.packages.some(pkg => pkg.name === 'html2what-engine')).toBe(true);
		expect(sbom.packages.some(pkg => pkg.name === 'vitest')).toBe(false);
		expect(sbom.packages.every(pkg => !pkg.downloadLocation.startsWith('/'))).toBe(true);
		expect(dependencies.dependencyCount).toBe(19);
		expect(dependencies.dependencies.every(dependency => dependency.allowed)).toBe(true);
	});

	test('checks the publish tarball without publishing', () => {
		const result = runNode(packScript, ['--json']);
		expect(result.status).toBe(0);
		const report = JSON.parse(result.stdout) as {
			ok: boolean;
			checks: readonly { description: string; satisfied: boolean; matches: readonly string[] }[];
		};
		expect(report.ok).toBe(true);
		expect(report.checks).toEqual(expect.arrayContaining([
			expect.objectContaining({ description: 'LICENSE', satisfied: true }),
			expect.objectContaining({ description: 'README.md', satisfied: true }),
			expect.objectContaining({ description: 'package.json', satisfied: true }),
			expect.objectContaining({ description: 'build output (dist/)', satisfied: true }),
		]));
	});

	test('attribution parser rejects missing and duplicate machine fields', () => {
		const helper = resolve(root, 'scripts/release/lib/attribution.mjs');
		const source = `import { parseAttribution } from ${JSON.stringify(helper)};\nconst value = parseAttribution(process.argv[1]);\nprocess.stdout.write(JSON.stringify(value));`;
		const missing = spawnSync(process.execPath, ['--input-type=module', '--eval', source, 'plain text'], { encoding: 'utf8' });
		const duplicate = spawnSync(process.execPath, ['--input-type=module', '--eval', source, '<!-- defuddle-attribution\nlicense: MIT\nlicense: MIT\n-->'], { encoding: 'utf8' });
		expect(JSON.parse(missing.stdout)).toEqual({ fields: {}, errors: ["missing machine-readable block 'defuddle-attribution'"] });
		expect(JSON.parse(duplicate.stdout).errors).toContain('duplicate attribution field: license');
	});
});
