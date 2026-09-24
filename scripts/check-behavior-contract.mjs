// RFC-3201 Story C — cross-module behavior-contract CI gate.
//
// Fail-closed integrity check over the behavior registry and the Story C
// contract manifest. The script imports the REAL production modules (the
// contract in `src/profile/behaviors/contract.ts` and everything it pulls in)
// by transpiling them to a temporary directory, so the gate checks the same
// single source of truth the pipeline uses — no duplicated manifests.
//
// Checked invariants (each failure carries a stable issue code):
//
//   registry-contract-invalid      pure contract validation returned issues
//                                  (missing/duplicate/unknown behavior, unknown
//                                  Profile kind, missing validator mapping,
//                                  missing canonicalizer/capability placeholder,
//                                  missing test reference)
//   missing-fixture                a referenced fixture file does not exist
//   missing-test                   a referenced acceptance test does not exist
//   missing-validator-mapping      the Profile validator does not cover a kind
//                                  required by the manifest
//
// The gate performs no network access and writes only to a temporary
// directory; the contract module itself stays DOM-free and filesystem-free.
//
// Usage: node scripts/check-behavior-contract.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entryPath = path.join(repoRoot, 'src/profile/behaviors/contract.ts');
const validatorPath = path.join(repoRoot, 'src/profile/validation/validator.ts');

// ---------------------------------------------------------------------------
// Transpile the DOM-free contract module chain into a temp dir and import it
// ---------------------------------------------------------------------------

function transpile(sourcePath, outDir) {
	const source = fs.readFileSync(sourcePath, 'utf8');
	const relative = path.relative(repoRoot, sourcePath);
	const outPath = path.join(outDir, relative.replace(/\.ts$/, '.js'));
	fs.mkdirSync(path.dirname(outPath), { recursive: true });
	const emitted = ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ES2022,
			inlineSourceMap: false,
		},
		fileName: sourcePath,
	}).outputText;
	// Node ESM needs explicit extensions on relative specifiers.
	const fixed = emitted.replace(
		/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g,
		(match, pre, spec, post) => (/\.js$/.test(spec) ? match : `${pre}${spec}.js${post}`)
	);
	fs.writeFileSync(outPath, fixed);
	return { outPath, next: relative };
}

function collectRelativeImports(sourcePath, seen) {
	const source = fs.readFileSync(sourcePath, 'utf8');
	const sf = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.ES2022, true);
	const specs = [];
	for (const statement of sf.statements) {
		if (
			ts.isImportDeclaration(statement) &&
			ts.isStringLiteral(statement.moduleSpecifier) &&
			statement.moduleSpecifier.text.startsWith('.')
		) {
			specs.push(statement.moduleSpecifier.text);
		}
	}
	const dir = path.dirname(sourcePath);
	for (const spec of specs) {
		const resolved = path.resolve(dir, `${spec}.ts`);
		if (!fs.existsSync(resolved) || seen.has(resolved)) continue;
		seen.add(resolved);
		collectRelativeImports(resolved, seen);
	}
}

async function loadContractModule() {
	const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'behavior-contract-'));
	const seen = new Set([entryPath]);
	collectRelativeImports(entryPath, seen);
	let entryOut = null;
	for (const sourcePath of seen) {
		const { outPath, next } = transpile(sourcePath, outDir);
		if (next === 'src/profile/behaviors/contract.ts') entryOut = outPath;
	}
	if (entryOut === null) {
		throw new Error('failed to transpile the behavior contract entry module');
	}
	return import(pathToFileUrl(entryOut));
}

function pathToFileUrl(p) {
	const resolved = path.resolve(p);
	return `file://${resolved.replace(/\\/g, '/')}`;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const failures = [];
const fail = (code, message) => failures.push(`[${code}] ${message}`);

const contractModule = await loadContractModule();

// 1. Pure contract validation (already runs at module load and throws, so
//    reaching this point means the in-memory manifest is valid — but re-run
//    explicitly so the gate reports codes instead of a thrown error).
const buildResult = contractModule.buildInitialBehaviorContract();
if (buildResult.ok !== true) {
	for (const issue of buildResult.issues) {
		fail('registry-contract-invalid', `${issue.code} (${issue.behaviorId || 'global'}): ${issue.message}`);
	}
} else {
	const contract = buildResult.contract;
	if (contract.entries.length !== 27) {
		fail(
			'registry-contract-invalid',
			`expected the initial manifest to cover 27 behaviors, found ${contract.entries.length}`
		);
	}
	for (const entry of contract.entries) {
		// 2. Placeholder invariants (fail-closed against placeholder drift).
		if (entry.canonicalizerStatus !== contractModule.CANONICALIZER_PLACEHOLDER) {
			fail('registry-contract-invalid', `missing-canonicalizer-placeholder (${entry.behaviorId})`);
		}
		if (entry.exporterCapabilityStatus !== contractModule.EXPORTER_CAPABILITY_PLACEHOLDER) {
			fail('registry-contract-invalid', `missing-capability-placeholder (${entry.behaviorId})`);
		}
		// 3. Acceptance tests must exist on disk.
		for (const ref of entry.testRefs) {
			if (!fs.existsSync(path.join(repoRoot, ref))) {
				fail('missing-test', `${ref} referenced by ${entry.behaviorId} does not exist`);
			}
		}
	}
}

// 4. Fixtures referenced by the registry must exist on disk.
for (const ref of contractModule.listInitialBehaviorFixtureRefs()) {
	if (!fs.existsSync(path.join(repoRoot, ref))) {
		fail('missing-fixture', `${ref} referenced by the behavior registry does not exist`);
	}
}

// 5. The Profile validator must cover every kind the manifest binds to it:
//    its KIND_PROPERTIES record (a compile-time-exhaustive Record over the
//    closed kind set) must list each kind as a key.
const validatorSource = fs.readFileSync(validatorPath, 'utf8');
const propsMatch = validatorSource.match(/KIND_PROPERTIES[^{]*\{([\s\S]*?)\n\}/);
if (propsMatch === null) {
	fail('missing-validator-mapping', 'cannot locate KIND_PROPERTIES in src/profile/validation/validator.ts');
} else {
	for (const kind of contractModule.PROFILE_NODE_KINDS ?? []) {
		const keyPattern = new RegExp(`^\\s*${kind}\\s*:`, 'm');
		if (!keyPattern.test(propsMatch[1])) {
			fail('missing-validator-mapping', `Profile validator does not cover kind '${kind}'`);
		}
	}
}

if (failures.length > 0) {
	console.error(`RFC-3201 behavior-contract gate failed with ${failures.length} issue(s):`);
	for (const failure of failures) console.error(`  ${failure}`);
	process.exit(1);
}

console.log('RFC-3201 behavior-contract gate passed: 27 behaviors fully bound.');
