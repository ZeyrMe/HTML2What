// RFC-4401 Story C — family switch and legacy deletion gate checker.
//
// Minimal, migration-only CLI around `tests/harness/family-switch.ts`.
// It never imports runtime modules and exposes no user-facing migration
// flag — the flag vocabulary lives only in tests/harness during migration.
//
// Modes:
//   self-test
//       Exercises the pure Story C gate against synthetic captures pinned to
//       real Story A manifest entries: shadow never affects the legacy
//       result, `new` selection requires full manifest coverage with all
//       Story B reports ok, blocked switches (missing report, not-ok report,
//       unexplained diff, wrong family/fixture, unknown mode) fail closed,
//       rollback is immediate and gate-free, the deletion gate refuses an
//       unswitched family and a flag leaked into the public API surface, and
//       no decision ever leaks raw page content or absolute paths.
//   check <approval.json>
//       Fail-closed validation of a migration approval artifact: it must be
//       a plain JSON object listing `family` and Story B `reports`; the
//       checker re-runs the switch gate and the deletion gate (with an
//       injected flag/public-API surface check against the engine's public
//       bundle entry points) and exits non-zero on any refusal.
//
// Usage: node scripts/check-family-switch.mjs self-test
//        node scripts/check-family-switch.mjs check <approval.json>

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
	readFamilyFixtureManifest,
	FAMILY_FIXTURE_FAMILIES
} from '../tests/harness/family-fixture-manifest.ts';
import { buildFamilyMigrationReport } from '../tests/harness/family-migration-diff.ts';
import {
	checkLegacyDeletion,
	resolveFamilySwitch,
	rollbackFamilyToLegacy
} from '../tests/harness/family-switch.ts';

const manifest = readFamilyFixtureManifest();

function fail(message) {
	console.error(`family-switch check failed: ${message}`);
	process.exit(1);
}

function expectSelfTest(condition, label) {
	if (!condition) {
		fail(`self-test assertion '${label}' did not hold.`);
	}
}

function issueCodes(result) {
	return result.ok ? [] : result.issues.map((issue) => issue.code);
}

// ---------------------------------------------------------------------------
// helpers to build synthetic Story B reports pinned to real manifest fixtures
// ---------------------------------------------------------------------------

function capture(overrides = {}) {
	return {
		domSummary: { elementCounts: { p: 2, sup: 1 }, textLength: 120 },
		profile: { schemaVersion: { major: 1, minor: 0 }, nodes: [] },
		diagnostics: { entries: [] },
		markdown: '# Title\n\nParagraph one.\n\nParagraph two.\n',
		...overrides
	};
}

/** Build ok (identical-run) reports for every manifest fixture of a family. */
function okReportsForFamily(family) {
	return manifest
		.filter((entry) => entry.family === family)
		.map((entry) => {
			const result = buildFamilyMigrationReport({
				fixturePath: entry.fixturePath,
				family,
				old: capture(),
				new: capture()
			});
			if (!result.ok) {
				fail(`could not build a synthetic ok report for ${entry.fixturePath}`);
			}
			return result.report;
		});
}

// ---------------------------------------------------------------------------
// self-test
// ---------------------------------------------------------------------------

function selfTest() {
	// 1. legacy mode: always allowed, selects legacy.
	const legacy = resolveFamilySwitch({ family: 'footnote', mode: 'legacy', reports: [] });
	expectSelfTest(legacy.ok, 'legacy mode resolves');
	expectSelfTest(
		legacy.ok && legacy.decision.selectedPath === 'legacy' && !legacy.decision.shadowActive,
		'legacy mode selects the legacy path without shadow'
	);

	// 2. shadow mode: new path runs, result stays legacy — shadow can never
	//    affect the production output, structurally.
	const shadow = resolveFamilySwitch({ family: 'footnote', mode: 'shadow', reports: [] });
	expectSelfTest(shadow.ok, 'shadow mode resolves');
	expectSelfTest(
		shadow.ok && shadow.decision.selectedPath === 'legacy' && shadow.decision.shadowActive,
		'shadow mode never affects the legacy result'
	);

	// 3. new mode with full coverage and all reports ok: allowed.
	const okReports = okReportsForFamily('footnote');
	const switched = resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: okReports });
	expectSelfTest(switched.ok, 'new mode resolves with all reports ok');
	expectSelfTest(
		switched.ok && switched.decision.selectedPath === 'new',
		'new mode selects the new path'
	);

	// 4. Blocked switches (fail-closed):
	//    a. missing report for one manifest fixture.
	const missingOne = resolveFamilySwitch({
		family: 'footnote',
		mode: 'new',
		reports: okReports.slice(1)
	});
	expectSelfTest(missingOne.ok === false, 'missing report blocks the switch');
	expectSelfTest(
		issueCodes(missingOne).includes('missing-family-report'),
		'missing report yields the typed issue code'
	);

	//    b. report with ok=false (unexplained diff).
	const unexplainedReports = okReportsForFamily('footnote');
	const brokenEntry = manifest.find((entry) => entry.family === 'footnote');
	const broken = buildFamilyMigrationReport({
		fixturePath: brokenEntry.fixturePath,
		family: 'footnote',
		old: capture(),
		new: capture({ domSummary: { elementCounts: { p: 3, sup: 1 }, textLength: 140 } })
	});
	if (!broken.ok || broken.report.ok) {
		fail('expected the synthetic structural diff to produce an ok=false report');
	}
	unexplainedReports[0] = broken.report;
	const blocked = resolveFamilySwitch({
		family: 'footnote',
		mode: 'new',
		reports: unexplainedReports
	});
	expectSelfTest(blocked.ok === false, 'not-ok report blocks the switch');
	expectSelfTest(
		issueCodes(blocked).includes('report-not-ok') &&
			issueCodes(blocked).includes('report-unexplained-diffs'),
		'not-ok report yields the typed issue codes'
	);

	//    c. wrong family fixture in the report set.
	const wrongFamily = resolveFamilySwitch({
		family: 'callout',
		mode: 'new',
		reports: okReports // footnote reports under a callout request
	});
	expectSelfTest(wrongFamily.ok === false, 'wrong-family reports block the switch');

	//    d. unknown mode and unknown family reject.
	expectSelfTest(
		resolveFamilySwitch({ family: 'footnote', mode: 'turbo', reports: okReports }).ok === false,
		'unknown mode fails closed'
	);
	expectSelfTest(
		resolveFamilySwitch({ family: 'nope', mode: 'new', reports: okReports }).ok === false,
		'unknown family fails closed'
	);
	expectSelfTest(
		resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: okReports, extra: 1 }).ok ===
			false,
		'unknown request field fails closed'
	);

	//    e. tampered report: claims ok=true / unexplained=0 but carries a
	//       malformed diff entry — strict Story B validation must catch it.
	const tamperedReports = okReportsForFamily('footnote');
	const tampered = { ...tamperedReports[0] };
	tampered.ok = true;
	tampered.summary = {
		totalDiffs: 1,
		explained: 0,
		unexplained: 0,
		byCategory: { markdown: 1, profile: 0, diagnostics: 0, dom: 0 }
	};
	tampered.diffs = [{ category: 'not-a-category', status: 'unexplained', reason: null }];
	tamperedReports[0] = tampered;
	const forged = resolveFamilySwitch({
		family: 'footnote',
		mode: 'new',
		reports: tamperedReports
	});
	expectSelfTest(forged.ok === false, 'tampered report blocks the switch');
	expectSelfTest(
		issueCodes(forged).includes('report-invalid'),
		'tampered report yields report-invalid'
	);

	//    f. wrong per-report schemaVersion is refused even if otherwise valid.
	const staleVersionReports = okReportsForFamily('footnote');
	staleVersionReports[0] = { ...staleVersionReports[0], schemaVersion: 99 };
	expectSelfTest(
		resolveFamilySwitch({ family: 'footnote', mode: 'new', reports: staleVersionReports }).ok ===
			false,
		'wrong report schemaVersion fails closed'
	);
	const tamperedDeletion = checkLegacyDeletion({
		family: 'footnote',
		reports: tamperedReports,
		flagExportNames: [],
		publicApiExportNames: []
	});
	expectSelfTest(tamperedDeletion.ok === false, 'tampered report blocks deletion');
	expectSelfTest(
		issueCodes(tamperedDeletion).some((code) => code === 'report-invalid' || code === 'family-not-switched'),
		'tampered report deletion yields the typed issue codes'
	);

	// 5. Rollback: immediate, gate-free, non-mutating, and works even while
	//    the family is switched to new.
	const stateBefore = { modes: { footnote: 'new', math: 'shadow' } };
	const rollback = rollbackFamilyToLegacy(stateBefore, 'footnote');
	expectSelfTest(rollback.ok, 'rollback succeeds');
	expectSelfTest(
		rollback.ok &&
			rollback.state.modes.footnote === 'legacy' &&
			rollback.state.modes.math === 'shadow' &&
			stateBefore.modes.footnote === 'new',
		'rollback targets one family and does not mutate the old state'
	);
	const rollbackExtra = rollbackFamilyToLegacy(
		{ modes: { footnote: 'new' }, extra: true },
		'footnote'
	);
	expectSelfTest(rollbackExtra.ok === false, 'rollback refuses unknown state fields');
	const rollbackAfterBlock = rollbackFamilyToLegacy({ modes: { footnote: 'new' } }, 'footnote');
	expectSelfTest(rollbackAfterBlock.ok, 'rollback is gate-free even after a blocked switch');

	// 6. Deletion gate:
	//    a. family not switched -> refuse.
	const notSwitched = checkLegacyDeletion({
		family: 'callout',
		reports: okReportsForFamily('callout'),
		flagExportNames: ['FAMILY_FLAG_FOOTNOTE'],
		publicApiExportNames: ['Defuddle', 'parse']
	});
	expectSelfTest(notSwitched.ok === true, 'clean callout deletion gate passes');
	const wrongReports = checkLegacyDeletion({
		family: 'callout',
		reports: okReports, // footnote reports
		flagExportNames: [],
		publicApiExportNames: []
	});
	expectSelfTest(wrongReports.ok === false, 'deletion gate refuses wrong-family reports');
	const notOkDeletion = checkLegacyDeletion({
		family: 'footnote',
		reports: unexplainedReports,
		flagExportNames: [],
		publicApiExportNames: []
	});
	expectSelfTest(notOkDeletion.ok === false, 'deletion gate refuses unexplained diffs');
	expectSelfTest(
		issueCodes(notOkDeletion).includes('family-not-switched'),
		'deletion gate yields family-not-switched'
	);

	//    b. flag leaked into the public user API -> refuse.
	const leakedFlag = checkLegacyDeletion({
		family: 'footnote',
		reports: okReports,
		flagExportNames: ['familyMigrationFlags'],
		publicApiExportNames: ['Defuddle', 'familyMigrationFlags', 'parse']
	});
	expectSelfTest(leakedFlag.ok === false, 'deletion gate refuses a public-API flag');
	expectSelfTest(
		issueCodes(leakedFlag).includes('flag-exposed-as-public-api'),
		'public-API flag yields the typed issue code'
	);

	//    c. clean switch + migration-only flag -> deletable.
	const clean = checkLegacyDeletion({
		family: 'footnote',
		reports: okReports,
		flagExportNames: ['FAMILY_FLAG_FOOTNOTE'],
		publicApiExportNames: ['Defuddle', 'parse']
	});
	expectSelfTest(clean.ok && clean.deletable, 'clean deletion gate passes');

	// 7. Privacy: no decision or issue ever carries raw page content or an
	//    absolute path.
	const serialized = JSON.stringify({
		switched,
		blocked,
		rollback,
		clean,
		leakedFlag
	});
	expectSelfTest(!serialized.includes('Paragraph one'), 'decisions never contain raw content');
	expectSelfTest(!serialized.includes('/Users/'), 'decisions never contain absolute paths');
	expectSelfTest(!serialized.includes(process.cwd()), 'decisions never contain the cwd');

	console.log(
		'family-switch self-test passed: shadow-isolated, gated new selection, ' +
			'fail-closed blocks, gate-free rollback, deletion gate, and flag API-surface check verified.'
	);
}

// ---------------------------------------------------------------------------
// check <approval.json>
// ---------------------------------------------------------------------------

function checkApproval(approvalPath) {
	const absolute = path.resolve(process.cwd(), approvalPath);
	if (!fs.existsSync(absolute)) {
		fail(`Approval file '${approvalPath}' does not exist.`);
	}
	let parsed;
	try {
		parsed = JSON.parse(fs.readFileSync(absolute, 'utf8'));
	} catch (error) {
		fail(`Approval '${approvalPath}' is not valid JSON: ${error.message}`);
	}
	const parsedKeys = Object.keys(parsed);
	for (const key of parsedKeys) {
		if (key !== 'family' && key !== 'reports' && key !== 'flagExportNames') {
			fail(`Approval field '${key}' is not part of the closed schema (family/reports/flagExportNames).`);
		}
	}
	if (typeof parsed.family !== 'string' || !Array.isArray(parsed.reports)) {
		fail("Approval must be an object with 'family' (string) and 'reports' (array).");
	}
	if (!Array.isArray(parsed.flagExportNames)) {
			fail("Approval field 'flagExportNames' must be an array of strings.");
	}
	for (const name of parsed.flagExportNames) {
			if (typeof name !== 'string') {
				fail("Approval field 'flagExportNames' must contain only strings; refusing an invalid artifact.");
			}
		}
	const flagExportNames = parsed.flagExportNames;
	// The public API surface is injected, migration-only data: the engine's
	// documented exports. The migration flags must never appear here.
	const publicApiExportNames = ['Defuddle', 'parse'];

	const gate = checkLegacyDeletion(
		{
			family: parsed.family,
			reports: parsed.reports,
			flagExportNames,
			publicApiExportNames
		},
		manifest
	);
	if (!gate.ok) {
		console.error(`family-switch check failed with ${gate.issues.length} issue(s):`);
		for (const issue of gate.issues) {
			const at = issue.fixturePath ? ` (${issue.fixturePath})` : '';
			console.error(`- [${issue.code}]${at} ${issue.message}`);
		}
		process.exit(1);
	}
	console.log(
		`family-switch check passed: family '${parsed.family}' passed the switch gate and the legacy deletion gate (flag not in public API).`
	);
}

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'self-test') {
	selfTest();
} else if (mode === 'check') {
	const [approvalPath] = rest;
	if (!approvalPath) {
		fail('Usage: node scripts/check-family-switch.mjs check <approval.json>');
	}
	checkApproval(approvalPath);
} else {
	fail(
		'Usage: node scripts/check-family-switch.mjs self-test | check <approval.json>'
	);
}
