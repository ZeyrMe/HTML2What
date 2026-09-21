import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import {
	EXTRACTOR_MIGRATION_INVENTORY,
	validateExtractorMigrationInventory,
} from '../../src/extractors/migration-inventory';

describe('RFC-4406 Story A extractor migration inventory', () => {
	test('covers every concrete registry entry exactly once and includes the two shared bases', () => {
		const registry = ExtractorRegistry.snapshot();
		const check = validateExtractorMigrationInventory(registry);
		expect(check).toEqual({ ok: true, missing: [], duplicate: [], unexpected: [] });
		expect(registry).toHaveLength(26);
		expect(EXTRACTOR_MIGRATION_INVENTORY).toHaveLength(28);
		expect(EXTRACTOR_MIGRATION_INVENTORY.filter(entry => entry.registry)).toHaveLength(registry.length);
		expect(EXTRACTOR_MIGRATION_INVENTORY.filter(entry => !entry.registry).map(entry => entry.extractorId)).toEqual([
		'base',
		'conversation',
	]);
	});

	test('is deeply frozen, deterministic, and points only at reviewed fixture paths', () => {
		expect(Object.isFrozen(EXTRACTOR_MIGRATION_INVENTORY)).toBe(true);
		for (const entry of EXTRACTOR_MIGRATION_INVENTORY) {
			expect(Object.isFrozen(entry)).toBe(true);
			expect(Object.isFrozen(entry.inputModes)).toBe(true);
			expect(Object.isFrozen(entry.reusableHandlers)).toBe(true);
			expect(entry.urlMatch).not.toContain('https://');
			expect(entry.domMatch.length).toBeGreaterThan(0);
			expect(entry.inputModes.length).toBeGreaterThan(0);
			expect(entry.fixture.startsWith('tests/fixtures/')).toBe(true);
			expect(existsSync(entry.fixture)).toBe(true);
			expect(entry.targetModule.startsWith('src/')).toBe(true);
		}
		const first = EXTRACTOR_MIGRATION_INVENTORY.map(entry => entry.extractorId);
		const second = EXTRACTOR_MIGRATION_INVENTORY.map(entry => entry.extractorId);
		expect(second).toEqual(first);
	});

	test('reports registry drift without mutating the reviewed inventory', () => {
		const before = EXTRACTOR_MIGRATION_INVENTORY.map(entry => entry.extractorId);
		const result = validateExtractorMigrationInventory([
			{ extractorId: 'xarticle', extractorName: 'XArticleExtractor' },
		]);
		expect(result.ok).toBe(false);
		expect(result.unexpected.length).toBeGreaterThan(0);
		expect(EXTRACTOR_MIGRATION_INVENTORY.map(entry => entry.extractorId)).toEqual(before);
	});
});
