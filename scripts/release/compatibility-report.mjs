// RFC-5304 Story B: deterministic compatibility report. Pure local reads
// (package.json, package-lock.json, .nvmrc, src/profile/document.ts); no
// network, no timestamps, no absolute paths. Output key order is fixed and
// values are sorted, so two runs on the same tree are byte-identical.
//
// Usage: node scripts/release/compatibility-report.mjs [--write]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { serializeStable } from './lib/sbom.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function readJson(file) {
	return JSON.parse(fs.readFileSync(path.join(repoRoot, file), 'utf8'));
}

function pinnedNodeMajor() {
	const raw = fs.readFileSync(path.join(repoRoot, '.nvmrc'), 'utf8').trim();
	const match = /^(\d+)/.exec(raw);
	return match ? Number(match[1]) : null;
}

/** Profile schema version is read from the source of truth (DOM-free factory). */
function profileSchemaVersion() {
	const source = fs.readFileSync(path.join(repoRoot, 'src', 'profile', 'document.ts'), 'utf8');
	const match = /PROFILE_SCHEMA_VERSION[^;]*?major:\s*(\d+),\s*minor:\s*(\d+)/s.exec(source);
	return match ? `${match[1]}.${match[2]}` : null;
}

/** Read the DOM-free compatibility manifest source of truth. */
function compatibilityManifest() {
	const source = fs.readFileSync(path.join(repoRoot, 'src', 'compatibility', 'manifest.ts'), 'utf8');
	const packageVersion = /packageVersion:\s*'([^']+)'/.exec(source)?.[1] ?? null;
	const profile = /profileSchema:\s*\{\s*major:\s*(\d+),\s*minor:\s*(\d+),\s*minCompatibleMinor:\s*(\d+)/s.exec(source);
	const handlerAbi = /handlerAbi:\s*(\d+)/.exec(source)?.[1] ?? null;
	const ruleCompilerAbi = /ruleCompilerAbi:\s*(\d+)/.exec(source)?.[1] ?? null;
	const ruleEngineAbi = /ruleEngineAbi:\s*(\d+)/.exec(source)?.[1] ?? null;
	return {
		packageVersion,
		profileSchema: profile ? { major: Number(profile[1]), minor: Number(profile[2]), minCompatibleMinor: Number(profile[3]) } : null,
		handlerAbi: handlerAbi === null ? null : Number(handlerAbi),
		ruleCompilerAbi: ruleCompilerAbi === null ? null : Number(ruleCompilerAbi),
		ruleEngineAbi: ruleEngineAbi === null ? null : Number(ruleEngineAbi)
	};
}

function buildReport() {
	const pkg = readJson('package.json');
	const lock = readJson('package-lock.json');
	/** DOM/exporter adapter versions: optionalDependencies first (what consumers
	 * actually resolve), then devDependencies (CI/test pins). */
	/** @type {Record<string, string>} */
	const optDeps = pkg.optionalDependencies ?? {};
	/** @type {Record<string, string>} */
	const devDeps = pkg.devDependencies ?? {};
	const manifest = compatibilityManifest();
	/** @param {string} name */
	const adapterVersion = (name) => optDeps[name] ?? devDeps[name] ?? null;

	return {
		tool: 'scripts/release/compatibility-report.mjs',
		story: 'RFC-5304/Story-B',
		package: { name: pkg.name, version: pkg.version, license: pkg.license },
		node: {
			pinnedReleaseMajor: pinnedNodeMajor(),
			pinnedBy: '.nvmrc (workflow uses node-version-file)',
			supportedRange: pkg.engines && typeof pkg.engines.node === 'string' ? pkg.engines.node : null,
			lockfileVersion: lock.lockfileVersion ?? null
		},
		dom: {
			nodeEntry: './dist/node.js (accepts any DOM Document implementation)',
			adapters: [
				{ name: 'linkedom', version: adapterVersion('linkedom'), status: 'used by CLI; optional consumer-side adapter' },
				{ name: 'jsdom', version: adapterVersion('jsdom'), status: 'second CI test environment' },
				{ name: 'temml', version: adapterVersion('temml'), status: 'optional math rendering dependency' },
				{ name: 'turndown', version: adapterVersion('turndown'), status: 'optional legacy markdown exporter dependency' }
			],
			abi: 'engine consumes a standard DOM Document; no linkedom/JSDOM concrete types in contracts'
		},
		exporter: {
			entrypoints: Object.keys(pkg.exports ?? {}).sort(),
			markdownLegacy: 'frozen per RFC-5103 (markdown compatibility freeze)',
			matrix: 'CommonMark, GFM, Obsidian, HTML, Plain Text exporters are shipped; capability coverage remains independently gated'
		},
		profile: {
			schemaVersion: profileSchemaVersion(),
			source: 'PROFILE_SCHEMA_VERSION in src/profile/document.ts',
			compatibilityGate: 'src/compatibility/gate.ts wired into Profile validation'
		},
		ruleAbi: {
			version: {
				handler: manifest.handlerAbi,
				compiler: manifest.ruleCompilerAbi,
				engine: manifest.ruleEngineAbi
			},
			status: 'ABI constants and compiler output are shipped; runtime package loading gate remains pending'
		},
		provenance: {
			pipeline: 'scripts/release/pipeline.mjs (never publishes)',
			publish: 'tag-triggered workflow only: .github/workflows/release.yml',
			sbom: 'docs/generated/release/sbom.json (Story A)'
		}
	};
}

const report = buildReport();
const json = serializeStable(report);

if (process.argv.includes('--write')) {
	const outDir = path.join(repoRoot, 'docs', 'generated', 'release');
	fs.mkdirSync(outDir, { recursive: true });
	fs.writeFileSync(path.join(outDir, 'compatibility-report.json'), json);
	process.stderr.write('wrote docs/generated/release/compatibility-report.json\n');
} else {
	process.stdout.write(json);
}
