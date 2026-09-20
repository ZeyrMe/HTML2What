// RFC-4401 Story A — family fixture manifest checker.
//
// Fails closed: any manifest issue (unknown family/behavior, duplicate or
// missing fixture, invalid path, missing family coverage) exits non-zero.
// The checker never writes, updates or creates expected output — it only
// validates. No network access; behavior ids and their Profile kinds are
// read from the generated behavior matrix (docs/generated/behavior-matrix.md),
// which is itself produced from the behavior registry.
//
// Usage: node scripts/check-family-fixture-manifest.mjs

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { FAMILY_FIXTURE_MANIFEST, validateFamilyFixtureManifest } from '../tests/harness/family-fixture-manifest.ts';
import { PROFILE_NODE_KINDS } from '../src/profile/nodes.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const matrixPath = path.join(repoRoot, 'docs/generated/behavior-matrix.md');

function parseBehaviorMatrix() {
	const text = fs.readFileSync(matrixPath, 'utf8');
	const behaviorKinds = {};
	for (const match of text.matchAll(/^\| (behavior\.[a-zA-Z]+\.default) \| ([a-zA-Z]+) \|/gm)) {
		behaviorKinds[match[1]] = match[2];
	}
	return behaviorKinds;
}

const behaviorKinds = parseBehaviorMatrix();
const knownBehaviorIds = Object.keys(behaviorKinds);
if (knownBehaviorIds.length === 0) {
	console.error(`No behavior ids parsed from ${matrixPath}; refusing to pass open.`);
	process.exit(1);
}

const result = validateFamilyFixtureManifest(FAMILY_FIXTURE_MANIFEST, {
	knownBehaviorIds,
	behaviorKinds,
	knownNodeKinds: PROFILE_NODE_KINDS,
	fixtureExists: (fixturePath) => fs.existsSync(path.join(repoRoot, fixturePath))
});

if (!result.ok) {
	console.error(`family-fixture-manifest check failed with ${result.issues.length} issue(s):`);
	for (const issue of result.issues) {
		const at = issue.fixturePath ? ` (${issue.fixturePath})` : '';
		console.error(`- [${issue.code}]${at} ${issue.message}`);
	}
	process.exit(1);
}

console.log(
	`family-fixture-manifest check passed: ${FAMILY_FIXTURE_MANIFEST.length} entries across all Story A families.`
);
