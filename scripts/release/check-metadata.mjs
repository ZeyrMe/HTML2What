// RFC-5304 Story A: release metadata / license / dependency / SBOM gate.
// Reads only local files (package.json, package-lock.json, docs/attribution.md,
// LICENSE) - no network, no DOM. Exits non-zero when any required item is
// missing so the release pipeline (Story B) can treat it as a hard gate.
//
// Usage: node scripts/release/check-metadata.mjs [--write]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ATTRIBUTION_FIELDS, readAttribution } from './lib/attribution.mjs';
import { buildSbom, serializeStable } from './lib/sbom.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT_DIR = path.join(repoRoot, 'docs/generated/release');

/**
 * @param {string} id
 * @returns {(ok: boolean, detail: string) => void}
 */
function makeCheck(recorder, id) {
	return (ok, detail) => recorder.push({ id, status: ok ? 'pass' : 'fail', detail });
}

function readJson(file) {
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main() {
	const write = process.argv.includes('--write');
	/** @type {Array<{id: string, status: string, detail: string}>} */
	const checks = [];
	/** @type {string[]} */
	const errors = [];

	const pkgJson = readJson(path.join(repoRoot, 'package.json'));
	const lock = readJson(path.join(repoRoot, 'package-lock.json'));
	const licenseText = fs.readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8');

	// 1. package.json declares MIT.
	const checkLicenseField = makeCheck(checks, 'package-license');
	checkLicenseField(pkgJson.license === 'MIT', `package.json license = ${String(pkgJson.license)}`);

	// 2. LICENSE file looks like MIT.
	const checkLicenseFile = makeCheck(checks, 'license-file');
	const licenseOk =
		/^MIT License\b/.test(licenseText) && licenseText.includes('Permission is hereby granted, free of charge');
	checkLicenseFile(licenseOk, 'LICENSE starts with "MIT License" and contains the MIT grant text');

	// 3. Attribution machine-readable fields.
	const { fields, errors: attributionErrors } = readAttribution(repoRoot);
	const checkAttribution = makeCheck(checks, 'attribution-fields');
	if (attributionErrors.length > 0) {
		checkAttribution(false, attributionErrors.join('; '));
	} else {
		const missing = ATTRIBUTION_FIELDS.filter((f) => !(f.key in fields));
		const invalid = ATTRIBUTION_FIELDS.filter((f) => f.key in fields && !f.test(fields[f.key]));
		if (missing.length > 0 || invalid.length > 0) {
			const parts = [];
			if (missing.length > 0) parts.push(`missing: ${missing.map((f) => f.key).join(', ')}`);
			if (invalid.length > 0) parts.push(`invalid: ${invalid.map((f) => `${f.key}=${fields[f.key]}`).join(', ')}`);
			checkAttribution(false, parts.join('; '));
		} else {
			checkAttribution(true, `all ${ATTRIBUTION_FIELDS.length} attribution fields valid`);
		}
	}

	// 4. package name/version agree with the lockfile root.
	const checkLockSync = makeCheck(checks, 'package-lock-sync');
	const lockRoot = lock.packages && lock.packages[''];
	const nameOk = lock.name === pkgJson.name && lockRoot && lockRoot.name === pkgJson.name;
	const versionOk = lock.version === pkgJson.version && lockRoot && lockRoot.version === pkgJson.version;
	checkLockSync(Boolean(nameOk && versionOk), `package.json/lock name=${String(pkgJson.name)} version=${String(pkgJson.version)}`);

	// 5. Production dependency licenses + SBOM.
	const { sbom, manifest, errors: sbomErrors, warnings, dependencies } = buildSbom({
		pkgJson,
		lock,
		repoRoot
	});
	const checkDeps = makeCheck(checks, 'production-dependency-licenses');
	if (sbomErrors.length > 0) {
		checkDeps(false, sbomErrors.join('; '));
	} else {
		checkDeps(true, `${dependencies.length} production dependencies, all licenses present and allowed`);
	}
	errors.push(...sbomErrors);

	// SBOM hard constraints: no dev deps, no absolute paths.
	const serialized = serializeStable(sbom);
	const checkSbomShape = makeCheck(checks, 'sbom-shape');
	const sbomIssues = [];
	if (/(\/Users\/|\/home\/|[A-Za-z]:\\\\|\/tmp\/)/.test(serialized)) sbomIssues.push('absolute path leaked into SBOM');
	if (sbom.packages.some((p) => p.SPDXID === 'SPDXRef-Package-Root' && p.name !== pkgJson.name)) {
		sbomIssues.push('SBOM root package mismatch');
	}
	checkSbomShape(sbomIssues.length === 0, sbomIssues.length === 0 ? 'SBOM has no dev deps and no absolute paths' : sbomIssues.join('; '));
	errors.push(...sbomIssues);

	const ok = checks.every((c) => c.status === 'pass');

	const report = {
		ok,
		tool: 'scripts/release/check-metadata.mjs',
		story: 'RFC-5304/Story-A',
		package: { name: pkgJson.name, version: pkgJson.version, license: pkgJson.license },
		upstream: {
			repository: fields['upstream-repository'] ?? null,
			version: fields['upstream-version'] ?? null,
			frozenCommit: fields['upstream-frozen-commit'] ?? null
		},
		productionDependencyCount: dependencies.length,
		warnings,
		checks
	};

	const json = serializeStable(report);
	process.stdout.write(json);

	for (const check of checks) {
		process.stderr.write(`[${check.status.toUpperCase()}] ${check.id}: ${check.detail}\n`);
	}

	if (write) {
		fs.mkdirSync(OUTPUT_DIR, { recursive: true });
		fs.writeFileSync(path.join(OUTPUT_DIR, 'sbom.json'), serializeStable(sbom));
		fs.writeFileSync(path.join(OUTPUT_DIR, 'dependencies.json'), serializeStable(manifest));
		fs.writeFileSync(path.join(OUTPUT_DIR, 'metadata-report.json'), json);
	}

	if (!ok) {
		process.stderr.write('release metadata gate FAILED\n');
		process.exit(1);
	}
	process.stderr.write('release metadata gate passed\n');
}

main();
