/**
 * RFC-6201 Story C final module-boundary contract.
 *
 * The last normalize/canonical-input modules are engine-owned implementations,
 * not adapters back to the retired facade, application session, source layer,
 * exporter layer, or a concrete DOM runtime. Story C also reuses the canonical
 * Store A/D Profile and golden evidence instead of creating another baseline.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../..');

const STORY_C_MODULES = [
	'src/stages/canonical-input.ts',
	'src/stages/normalize/media-resources.ts',
	'src/stages/normalize/fallback-body.ts',
	'src/stages/normalize/extractor-output.ts',
	'src/stages/normalize/dom-adapter.ts',
	'src/stages/normalize/standard-dom-adapter.ts',
	'src/stages/normalize/profile-canonicalizer.ts',
] as const;

const FORBIDDEN_IMPORTS = [
	/(?:^|\/)application\/(?!contracts\/canonical-extraction$)/,
	/(?:^|\/)extraction-session$/,
	/(?:^|\/)(?:stages\/)?ports$/,
	/(?:^|\/)(?:defuddle|compatibility)(?:\/|$)/,
	/(?:^|\/)(?:public|hard-fork|sources|exporters)(?:\/|$)/,
	/^(?:jsdom|linkedom|happy-dom)(?:\/|$)/,
] as const;

const RETIRED_OWNERSHIP_TERMS = [
	/legacy[^a-z0-9]+`?Defuddle/i,
	/legacy\s+(?:behavior|renderer|trust order|embed rule|flavor|parity|figure|table-cell|pages|block flow)/i,
	/legacy\s+(?:metadata|response|option bag)/i,
	/historical\s+application-layer/i,
	/old\s+projection\/facade/i,
	/five\s+ports/i,
	/legacyFigureImage/,
] as const;

function importSpecifiers(file: string, source: string): string[] {
	const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
	const specifiers: string[] = [];
	for (const statement of ast.statements) {
		if (
			ts.isImportDeclaration(statement)
			&& ts.isStringLiteral(statement.moduleSpecifier)
		) {
			specifiers.push(statement.moduleSpecifier.text);
		}
		if (
			ts.isExportDeclaration(statement)
			&& statement.moduleSpecifier
			&& ts.isStringLiteral(statement.moduleSpecifier)
		) {
			specifiers.push(statement.moduleSpecifier.text);
		}
	}
	return specifiers;
}

function violatesImportBoundary(specifier: string): boolean {
	return FORBIDDEN_IMPORTS.some((pattern) => pattern.test(specifier));
}

describe('RFC-6201 Story C final module boundaries', () => {
	test('the retired ports adapter stays deleted and all terminal modules exist', () => {
		expect(existsSync(join(ROOT, 'src/stages/ports.ts'))).toBe(false);
		for (const file of STORY_C_MODULES) {
			expect(existsSync(join(ROOT, file)), `${file} must exist`).toBe(true);
		}
	});

	test('terminal modules cannot depend on retired orchestration or neighboring product layers', () => {
		const violations: string[] = [];
		for (const file of STORY_C_MODULES) {
			const source = readFileSync(join(ROOT, file), 'utf8');
			for (const specifier of importSpecifiers(file, source)) {
				if (violatesImportBoundary(specifier)) {
					violations.push(`${file}: ${specifier}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	test('the import boundary rejects representative forbidden dependencies', () => {
		for (const specifier of [
			'../../application/extraction-session',
			'../ports',
			'../../public/read',
			'../../sources/contracts',
			'../../exporters/contracts',
			'linkedom',
		]) {
			expect(violatesImportBoundary(specifier), specifier).toBe(true);
		}
	});

	test('terminal modules describe canonical ownership without migration-era names', () => {
		const violations: string[] = [];
		for (const file of STORY_C_MODULES) {
			const source = readFileSync(join(ROOT, file), 'utf8');
			for (const term of RETIRED_OWNERSHIP_TERMS) {
				if (term.test(source)) violations.push(`${file}: ${term.source}`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('Story C reuses the single Store A/D Profile and golden evidence', () => {
		expect(existsSync(join(ROOT, 'tests/golden/hard-fork/full-manifest.json'))).toBe(true);
		expect(existsSync(join(ROOT, 'src/exporters/capabilities/final-summary.ts'))).toBe(true);
		expect(existsSync(join(ROOT, 'tests/expected'))).toBe(false);
	});
});
