// RFC-5103 Story C: CI compatibility report.
//
// Compares a baseline Story-A manifest against a current manifest and emits a
// deterministic, privacy-preserving CI report. Reuses the Story-B classifier as
// a shared pure module (same manifest validation, same diff computation, same
// allowlist fail-closed semantics, imported read-only — no subprocess, no
// environment-dependent paths). AST/semantic equivalence is never
// auto-detected as compatible: every hash difference must be registered in the
// allowlist or the tool fails closed.
//
// Privacy/truncation rules: the report contains NO hashes, NO fixture bodies,
// NO allowlist reason text, NO input content, NO secrets, NO absolute paths,
// and NO timestamps. Per-item output is limited to fixture/path/kind/category/
// status plus a bounded summary string truncated to --max-detail-chars
// (default 240; accepted range 16..4096; each serialized item's summary stays
// within the budget, truncated with an ellipsis when exceeded). The tool never
// writes to tests/expected and never updates any golden; it only reads
// manifests/allowlist/classifications and prints to stdout.
//
// Usage:
//   node scripts/compatibility/compatibility-report.mjs \
//     --baseline <manifest> --current <manifest> \
//     [--allowlist <path>] [--classifications <json-file>] \
//     [--max-detail-chars <n>] [--json] [--help]
//
// Exit codes (identical fail-closed semantics to the Story-B classifier):
//   0 = clean, or every difference registered, valid, non-expired, non-breaking
//   1 = unregistered difference, breaking difference, or schema/validation error
//   2 = command-line usage error

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
	DEFAULT_ALLOWLIST,
	ValidationError,
	assertNoStaleAllowlistEntries,
	classifyDiffs,
	computeDiffs,
	loadAllowlist,
	loadClassifications,
	readJson,
	validateManifest
} from './diff-classifier.mjs';

const SCHEMA_VERSION = 1;
const TOOL = 'scripts/compatibility/compatibility-report.mjs';
const STORY = 'RFC-5103/Story-C';
const CLASSIFIER_TOOL = 'scripts/compatibility/diff-classifier.mjs';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const DEFAULT_MAX_DETAIL_CHARS = 240;
const MIN_MAX_DETAIL_CHARS = 16;
const MAX_MAX_DETAIL_CHARS = 4096;
const ELLIPSIS = '…';
const KINDS = ['markdown', 'profile', 'diagnostics', 'fixture'];
// Fixed summary text template — deliberately free of any file content.
const ITEM_SUMMARY_TEMPLATE = '{status} {category} difference in {kind} artifact';

/**
 * Truncate a detail string to at most `budget` characters (including the
 * ellipsis when truncation happens). Only ever applied to non-secret metadata.
 * @param {string} text @param {number} budget
 */
function truncateDetail(text, budget) {
	if (text.length <= budget) return text;
	const keep = Math.max(0, budget - ELLIPSIS.length);
	return `${text.slice(0, keep)}${ELLIPSIS}`;
}

/**
 * @param {string} raw
 * @returns {number | null} parsed integer, or null when invalid
 */
function parsePositiveInt(raw) {
	if (!/^\d+$/.test(raw)) return null;
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) return null;
	return value;
}

/**
 * @param {string[]} rawArgs
 * @returns {{ baseline: string, current: string, allowlist: string | null, classifications: string | null, maxDetailChars: number, json: boolean, help: boolean }}
 */
function parseArgs(rawArgs) {
	const parsed = { baseline: '', current: '', allowlist: null, classifications: null, maxDetailChars: DEFAULT_MAX_DETAIL_CHARS, json: false, help: false };
	for (let index = 0; index < rawArgs.length; index++) {
		const arg = rawArgs[index];
		const value = () => {
			const next = rawArgs[index + 1];
			if (typeof next !== 'string' || next.length === 0 || next.startsWith('--')) {
				console.error(`error: ${arg} requires a value argument`);
				process.exit(2);
			}
			index++;
			return next;
		};
		if (arg === '--baseline') parsed.baseline = value();
		else if (arg === '--current') parsed.current = value();
		else if (arg === '--allowlist') parsed.allowlist = value();
		else if (arg === '--classifications') parsed.classifications = value();
		else if (arg === '--max-detail-chars') {
			const raw = value();
			const parsedChars = parsePositiveInt(raw);
			if (parsedChars === null || parsedChars < MIN_MAX_DETAIL_CHARS || parsedChars > MAX_MAX_DETAIL_CHARS) {
				console.error(`error: --max-detail-chars must be an integer between ${MIN_MAX_DETAIL_CHARS} and ${MAX_MAX_DETAIL_CHARS}, found ${JSON.stringify(raw)}`);
				process.exit(2);
			}
			parsed.maxDetailChars = parsedChars;
		}
		else if (arg === '--json') parsed.json = true;
		else if (arg === '--help' || arg === '-h') parsed.help = true;
		else {
			console.error(`error: unknown argument ${arg}`);
			process.exit(2);
		}
	}
	if (!parsed.help) {
		for (const key of /** @type {('baseline' | 'current')[]} */ (['baseline', 'current'])) {
			if (!parsed[key]) {
				console.error(`error: --${key} is required`);
				process.exit(2);
			}
		}
	}
	return parsed;
}

/**
 * Build the deterministic report document.
 * @param {{ items: Array<{ fixture: string, path: string, kind: string, category: string, status: string }>, counts: { allowed: number, unregistered: number, breaking: number } }} classified
 * @param {{ baseline: string, current: string, allowlist: string, classifications: string | null, maxDetailChars: number }} inputs
 */
function buildReport(classified, inputs) {
	/** @type {Record<string, { total: number, allowed: number, unregistered: number, breaking: number }>} */
	const byKind = {};
	for (const kind of KINDS) byKind[kind] = { total: 0, allowed: 0, unregistered: 0, breaking: 0 };
	const items = classified.items.map(item => {
		const bucket = byKind[item.kind] ?? { total: 0, allowed: 0, unregistered: 0, breaking: 0 };
		bucket.total++;
		if (item.status === 'allowed') bucket.allowed++;
		else if (item.status === 'unregistered') bucket.unregistered++;
		else if (item.status === 'breaking') bucket.breaking++;
		// Summary is a fixed template over non-secret fields only, truncated to
		// the per-item budget; no hash, no content, no allowlist reason text.
		const summary = truncateDetail(
			ITEM_SUMMARY_TEMPLATE
				.replace('{status}', item.status)
				.replace('{category}', item.category)
				.replace('{kind}', item.kind),
			inputs.maxDetailChars
		);
		return {
			fixture: truncateDetail(item.fixture, inputs.maxDetailChars),
			path: truncateDetail(item.path, inputs.maxDetailChars),
			kind: item.kind,
			category: item.category,
			status: item.status,
			summary
		};
	});
	const totals = {
		diffs: items.length,
		allowed: classified.counts.allowed,
		unregistered: classified.counts.unregistered,
		breaking: classified.counts.breaking
	};
	return {
		schemaVersion: SCHEMA_VERSION,
		tool: TOOL,
		story: STORY,
		classifier: CLASSIFIER_TOOL,
		baseline: inputs.baseline,
		current: inputs.current,
		allowlist: inputs.allowlist,
		classifications: inputs.classifications,
		maxDetailChars: inputs.maxDetailChars,
		summary: {
			byKind,
			totals,
			exitCode: totals.unregistered > 0 || totals.breaking > 0 ? 1 : 0
		},
		items
	};
}

/** @param {{ items: Array<{ fixture: string, path: string, kind: string, category: string, status: string, summary: string }>, summary: { byKind: Record<string, { total: number, allowed: number, unregistered: number, breaking: number }>, totals: { diffs: number, allowed: number, unregistered: number, breaking: number }, exitCode: number }, baseline: string, current: string, allowlist: string }} report */
function printHuman(report) {
	console.log(`baseline: ${report.baseline}`);
	console.log(`current:  ${report.current}`);
	console.log(`allowlist: ${report.allowlist}`);
	for (const kind of KINDS) {
		const bucket = report.summary.byKind[kind];
		console.log(`${kind}: ${bucket.total} total, ${bucket.allowed} allowed, ${bucket.unregistered} unregistered, ${bucket.breaking} breaking`);
	}
	for (const item of report.items) {
		// Human-readable line still leaks no content: only truncated metadata.
		console.log(`${item.status}\t${item.category}\t${item.kind}\t${item.summary}`);
	}
	console.log(`totals: ${report.summary.totals.diffs} diff(s), ${report.summary.totals.allowed} allowed, ${report.summary.totals.unregistered} unregistered, ${report.summary.totals.breaking} breaking`);
}

/**
 * Load the allowlist for the report. Default allowlist path may be absent
 * (treated as empty, fail-closed on any diff); an explicitly provided path
 * that cannot be read is an error. Semantics identical to the classifier.
 * @param {string | null} explicitPath @param {string} today
 */
function loadAllowlistArg(explicitPath, today) {
	const allowlistPath = explicitPath ?? DEFAULT_ALLOWLIST;
	if (fs.existsSync(path.join(repoRoot, allowlistPath))) {
		return loadAllowlist('allowlist', readJson('allowlist', allowlistPath), today);
	}
	if (explicitPath !== null) {
		throw new ValidationError('allowlist', [`cannot read file: ${allowlistPath}`]);
	}
	return new Map();
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.help) {
		console.log(`Usage: node ${TOOL} --baseline <manifest> --current <manifest> [--allowlist <path>] [--classifications <json-file>] [--max-detail-chars <n>] [--json]`);
		console.log(`Default allowlist (when --allowlist is omitted): ${DEFAULT_ALLOWLIST}`);
		console.log(`--max-detail-chars default ${DEFAULT_MAX_DETAIL_CHARS}, accepted range ${MIN_MAX_DETAIL_CHARS}..${MAX_MAX_DETAIL_CHARS}.`);
		console.log('Exit codes: 0 = clean/all differences registered and non-breaking; 1 = unregistered difference, breaking difference, or schema error; 2 = usage error.');
		return;
	}

	const today = new Date().toISOString().slice(0, 10);

	try {
		const baseline = validateManifest('baseline manifest', readJson('baseline manifest', args.baseline));
		const current = validateManifest('current manifest', readJson('current manifest', args.current));

		const allowlistPath = args.allowlist ?? DEFAULT_ALLOWLIST;
		const allowlistEntries = loadAllowlistArg(args.allowlist, today);

		/** @type {Map<string, string>} */
		let classifications = new Map();
		if (args.classifications !== null) {
			classifications = loadClassifications('classifications', readJson('classifications', args.classifications));
		}

		const diffs = computeDiffs(baseline, current);

		// Explicit classifications must be anchored to actual hash differences
		// (same rule as the classifier — no free-floating declarations).
		const diffKeys = new Set(diffs.map(diff => `${diff.fixture}\u0000${diff.path}`));
		for (const key of classifications.keys()) {
			if (!diffKeys.has(key)) {
				const [fixture, artifactPath] = key.split('\u0000');
				throw new ValidationError('classifications', [`classification for unchanged or nonexistent item: fixture=${fixture} path=${artifactPath}`]);
			}
		}

		const classified = classifyDiffs(diffs, allowlistEntries, classifications);
		const usedAllowlistKeys = new Set(
			diffs.map(diff => `${diff.fixture}\u0000${diff.path}`).filter(key => allowlistEntries.has(key)));
		assertNoStaleAllowlistEntries(allowlistEntries, usedAllowlistKeys);

		const report = buildReport(classified, {
			baseline: args.baseline,
			current: args.current,
			allowlist: allowlistPath,
			classifications: args.classifications,
			maxDetailChars: args.maxDetailChars
		});

		if (args.json) {
			process.stdout.write(`${JSON.stringify(report, null, '\t')}\n`);
		} else {
			printHuman(report);
			if (report.summary.exitCode === 1) {
				console.error('error: unregistered or breaking differences present — register them in the allowlist (fixture/path/category/reason/rfc/reviewer/expires) or fix the regression');
			}
		}
		process.exit(report.summary.exitCode);
	} catch (error) {
		if (error instanceof ValidationError) {
			console.error(`error: ${error.message}`);
			process.exit(1);
		}
		console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	}
}

main();
