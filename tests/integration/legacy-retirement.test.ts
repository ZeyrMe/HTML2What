import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const sourceRoot = resolve(root, 'src');

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) return sourceFiles(path);
		return statSync(path).isFile() && /\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [path] : [];
	});
}

describe('RFC-2401 Story C legacy retirement', () => {
	test('removes retired orchestrator and compatibility identifiers from production source', () => {
		const source = sourceFiles(sourceRoot)
			.map((path) => readFileSync(path, 'utf8'))
			.join('\n');

		expect(source).not.toMatch(/parseInternal|runOrchestratedPipeline|parseWithLegacyRetries/);
		expect(source).not.toMatch(/LegacyExtractionSession|LegacyPipelineInput|createLegacyStagePorts/);
		expect(source).not.toMatch(/stages[\\/]legacy|compat adapter/);
	});

	test('keeps one orchestrator implementation and a policy-owned application path', () => {
		const orchestrator = readFileSync(resolve(root, 'src/core/pipeline/orchestrator.ts'), 'utf8');
		const extraction = readFileSync(resolve(root, 'src/application/extract.ts'), 'utf8');
		const session = readFileSync(resolve(root, 'src/application/extraction-session.ts'), 'utf8');
		const facade = readFileSync(resolve(root, 'src/defuddle.ts'), 'utf8');

		expect((orchestrator.match(/export function runOrchestrator\b/g) ?? []).length).toBe(1);
		expect(extraction).toContain("from './extraction-session'");
		expect(session).toContain("from '../core/pipeline/orchestrator'");
		expect(session).toContain('runOrchestrator');
		expect(facade).toContain("from './application/extract'");
		expect(facade).not.toMatch(/from\s+['"][^'"]*(?:stages|handlers|extractors|markdown|removals|elements)\//);
	});

	test('retains permanent gates and the RFC-4401 migration harness', () => {
		const required = [
			'tests/contract/live-dom-immutability.test.ts',
			'tests/extractor-xss.test.ts',
			'tests/unit/profile-validator.test.ts',
			'tests/unit/handler-validation.test.ts',
			'tests/contract/public-api-runtime.test.ts',
			'tests/integration/family-switch.test.ts',
			'tests/harness/family-switch.ts',
			'docs/rfc/rfc-4401-family-migration-harness.zh-CN.md'
		];

		for (const relativePath of required) {
			expect(statSync(resolve(root, relativePath)).isFile(), relativePath).toBe(true);
		}
	});
});
