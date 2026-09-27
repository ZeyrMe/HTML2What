/**
 * RFC-7301: orchestrator policy shell retirement, fail-closed contract.
 *
 * The fixed five-stage `runOrchestrator` is the only core runner and stays
 * the sole executor of canonical stage execution. The historical async
 * policy wrapper (`runOrchestratorWithPolicy` and its policy-only types and
 * helpers) was retired: source fallback, attempt retry, and cancellation are
 * owned exclusively by the canonical application policy contracts
 * (`canonical-async-extraction.ts`, `canonical-attempt-policy.ts`,
 * `fallback-policy.ts`). Production `src/` must never re-introduce the
 * retired names, and the fixed runner must keep its production importer.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	OrchestratorAbortError,
	runOrchestrator,
	type OrchestratorOptions,
	type OrchestratorPorts,
	type OrchestratorResult,
	type StageObserver
} from '../../src/core/pipeline/orchestrator';

const ROOT = resolve(__dirname, '../..');
const SRC_DIR = join(ROOT, 'src');

/** Retired policy-wrapper surface: zero hits allowed in production src. */
const RETIRED_POLICY_NAMES = [
	'runOrchestratorWithPolicy',
	'OrchestratorPolicyOptions',
	'OrchestratorSource',
	'resolvePipelineInput',
	'executeStageWithPolicy',
	'validateMaxRetries'
] as const;

function listSourceFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...listSourceFiles(path));
		} else if (entry.isFile() && /\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
			files.push(path);
		}
	}
	return files;
}

describe('RFC-7301: orchestrator policy shell retirement (fail-closed)', () => {
	test('production src has zero hits for the retired policy wrapper surface', () => {
		const offenders: string[] = [];
		for (const file of listSourceFiles(SRC_DIR)) {
			const source = readFileSync(file, 'utf8');
			for (const name of RETIRED_POLICY_NAMES) {
				if (source.includes(name)) {
					offenders.push(`${file}: ${name}`);
				}
			}
		}
		expect(offenders).toEqual([]);
	});

	test('the fixed five-stage runner remains the only core orchestrator entry point', () => {
		expect(typeof runOrchestrator).toBe('function');
		expect(new OrchestratorAbortError('aborted')).toBeInstanceOf(OrchestratorAbortError);
		const typeProbes: unknown[] = [
			null as OrchestratorOptions | null,
			null as OrchestratorPorts<never, never, never> | null,
			null as OrchestratorResult<never> | null,
			null as StageObserver | null
		];
		expect(typeProbes).toHaveLength(4);
	});

	test('canonical stage execution is the production importer of runOrchestrator', () => {
		const source = readFileSync(join(ROOT, 'src/application/canonical-stage-execution.ts'), 'utf8');
		expect(source).toMatch(
			/import\s*\{[^}]*\brunOrchestrator\b[^}]*\}\s*from\s*'\.\.\/core\/pipeline\/orchestrator'/
		);
	});
});
