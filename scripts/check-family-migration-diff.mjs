// RFC-4401 Story B — migration dual-run diff checker.
//
// Minimal, migration-only CLI around `tests/harness/family-migration-diff.ts`.
// It never imports runtime modules and exposes no user-facing migration flag.
//
// Modes:
//   self-test [--write-artifact <file>]
//       Runs the pure diff harness against synthetic old/new captures pinned
//       to real Story A manifest entries: identical runs, an explained
//       serialization diff (math fixture), an unexplained structural diff
//       (must yield ok=false), a fail-closed unknown-field rejection, and a
//       byte-identical repeat-serialization check. Optionally writes the
//       resulting artifact JSON for CI storage — it never touches
//       tests/expected/.
//   check <artifact.json>
//       Fail-closed artifact validation: any schema issue, unknown field,
//       non-closed-set category, inconsistent `ok`, or any report with
//       ok=false exits non-zero.
//
// Usage: node scripts/check-family-migration-diff.mjs self-test [--write-artifact <file>]
//        node scripts/check-family-migration-diff.mjs check <artifact.json>

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
	buildFamilyMigrationReport,
	serializeMigrationReports,
	validateMigrationReportArtifact
} from '../tests/harness/family-migration-diff.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
	console.error(`family-migration-diff check failed: ${message}`);
	process.exit(1);
}

function expectSelfTest(condition, label) {
	if (!condition) {
		fail(`self-test assertion '${label}' did not hold.`);
	}
}

// ---------------------------------------------------------------------------
// self-test
// ---------------------------------------------------------------------------

function capture(overrides = {}) {
	return {
		domSummary: { elementCounts: { p: 2, img: 1 }, textLength: 120 },
		profile: { schemaVersion: { major: 1, minor: 0 }, nodes: [] },
		diagnostics: { entries: [] },
		markdown: '# Title\n\nParagraph one.\n\nParagraph two.\n',
		...overrides
	};
}

function selfTest(writeArtifact) {
	const reports = [];

	// 1. Identical old/new runs: ok, zero diffs.
	const identical = buildFamilyMigrationReport({
		fixturePath: 'tests/fixtures/footnotes--hr-sup-numbered.html',
		family: 'footnote',
		old: capture(),
		new: capture()
	});
	expectSelfTest(identical.ok, 'identical runs build a report');
	expectSelfTest(identical.report.ok === true, 'identical runs are ok');
	expectSelfTest(identical.report.summary.totalDiffs === 0, 'identical runs have zero diffs');
	reports.push(identical.report);

	// 2. Markdown-only diff on the KaTeX fixture: serialization is an allowed
	//    (explained) difference there, so the report stays ok.
	const serializationDiff = buildFamilyMigrationReport({
		fixturePath: 'tests/fixtures/math--katex.html',
		family: 'math',
		old: capture({ markdown: '# Title\n\n$$x$$\n' }),
		new: capture({ markdown: '# Title\n\n$$ x $$\n' })
	});
	expectSelfTest(serializationDiff.ok, 'serialization diff builds a report');
	expectSelfTest(serializationDiff.report.ok === true, 'explained serialization diff stays ok');
	expectSelfTest(
		serializationDiff.report.diffs.length === 1 &&
			serializationDiff.report.diffs[0].category === 'serialization' &&
			serializationDiff.report.diffs[0].status === 'explained',
		'serialization diff is classified and explained'
	);
	reports.push(serializationDiff.report);

	// 3. Structural diff without an allowed structural difference: ok=false.
	const structuralDiff = buildFamilyMigrationReport({
		fixturePath: 'tests/fixtures/callouts--obsidian-publish-callouts.html',
		family: 'callout',
		old: capture(),
		new: capture({ domSummary: { elementCounts: { p: 3, img: 1 }, textLength: 140 } })
	});
	expectSelfTest(structuralDiff.ok, 'structural diff builds a report');
	expectSelfTest(structuralDiff.report.ok === false, 'unexplained structural diff fails');
	expectSelfTest(structuralDiff.report.summary.unexplained === 1, 'structural diff is unexplained');
	expectSelfTest(
		!JSON.stringify(structuralDiff.report).includes('Paragraph one'),
		'report never contains raw Markdown content'
	);
	reports.push(structuralDiff.report);

	// 4. Fail-closed: unknown input field is rejected.
	const unknownField = buildFamilyMigrationReport({
		fixturePath: 'tests/fixtures/math--katex.html',
		family: 'math',
		old: capture(),
		new: capture(),
		extraField: 'nope'
	});
	expectSelfTest(unknownField.ok === false, 'unknown input field fails closed');
	expectSelfTest(
		unknownField.issues.some((issue) => issue.code === 'unknown-input-field'),
		'unknown input field yields the typed issue code'
	);

	// 5. Determinism: repeated serialization is byte-identical, and report
	//    input order does not matter.
	const first = serializeMigrationReports([...reports].reverse());
	const second = serializeMigrationReports(reports);
	expectSelfTest(first === second, 'serialization is byte-identical across runs and input order');

	// 6. The artifact round-trips through fail-closed validation.
	const parsed = JSON.parse(first);
	const validated = validateMigrationReportArtifact(parsed);
	expectSelfTest(validated.ok, 'serialized artifact passes fail-closed validation');
	const tampered = JSON.parse(first);
	tampered.reports[0].ok = !tampered.reports[0].ok;
	const rejected = validateMigrationReportArtifact(tampered);
	expectSelfTest(rejected.ok === false, 'tampered artifact is rejected');

	console.log(first);
	console.log(
		`family-migration-diff self-test passed: ${reports.length} reports, ` +
			`${reports.filter((report) => report.ok).length} ok, byte-identical serialization verified.`
	);

	if (writeArtifact) {
		const target = path.resolve(process.cwd(), writeArtifact);
		if (target.startsWith(path.join(repoRoot, 'tests', 'expected'))) {
			fail('Refusing to write the artifact into tests/expected/.');
		}
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, first);
		console.log(`Artifact written to ${writeArtifact}.`);
	}
}

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

function checkArtifact(artifactPath) {
	const absolute = path.resolve(process.cwd(), artifactPath);
	if (!fs.existsSync(absolute)) {
		fail(`Artifact file '${artifactPath}' does not exist.`);
	}
	let parsed;
	try {
		parsed = JSON.parse(fs.readFileSync(absolute, 'utf8'));
	} catch (error) {
		fail(`Artifact '${artifactPath}' is not valid JSON: ${error.message}`);
	}
	const validated = validateMigrationReportArtifact(parsed);
	if (!validated.ok) {
		console.error(
			`family-migration-diff check failed with ${validated.issues.length} artifact issue(s):`
		);
		for (const issue of validated.issues) {
			const at = issue.fixturePath ? ` (${issue.fixturePath})` : '';
			console.error(`- [${issue.code}]${at} ${issue.message}`);
		}
		process.exit(1);
	}
	const notOk = parsed.reports.filter((report) => report.ok !== true);
	if (notOk.length > 0) {
		console.error(
			`family-migration-diff check failed: ${notOk.length} report(s) with unexplained differences:`
		);
		for (const report of notOk) {
			const categories = report.diffs
				.filter((diff) => diff.status === 'unexplained')
				.map((diff) => diff.category)
				.join(', ');
			console.error(`- ${report.fixturePath}: unexplained [${categories}]`);
		}
		process.exit(1);
	}
	console.log(
		`family-migration-diff check passed: ${parsed.reports.length} report(s), zero unexplained diffs.`
	);
}

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'self-test') {
	const writeIndex = rest.indexOf('--write-artifact');
	const writeArtifact = writeIndex >= 0 ? rest[writeIndex + 1] : undefined;
	selfTest(writeArtifact);
} else if (mode === 'check') {
	const [artifactPath] = rest;
	if (!artifactPath) {
		fail('Usage: node scripts/check-family-migration-diff.mjs check <artifact.json>');
	}
	checkArtifact(artifactPath);
} else {
	fail('Usage: node scripts/check-family-migration-diff.mjs self-test [--write-artifact <file>] | check <artifact.json>');
}
