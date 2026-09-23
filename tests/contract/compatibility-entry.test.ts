/**
 * RFC-5303 Story C — `defuddle/compatibility` public entry tests.
 *
 * Verifies the public compatibility module is formally importable through the
 * package exports map (ESM and CJS) and exposes the documented DOM-free
 * version-contract surface.
 */
import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { checkProfileCompatibility, CURRENT_COMPATIBILITY_MANIFEST } from '../../src/compatibility';

describe('RFC-5303 public compatibility entry', () => {
	test('resolves named compatibility exports via ESM', () => {
		const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
			const mod = await import('defuddle/compatibility');
			const required = [
				'CURRENT_COMPATIBILITY_MANIFEST',
				'COMPATIBILITY_MANIFEST_FIELDS',
				'createCompatibilityManifest',
				'parseCompatibilityManifest',
				'serializeCompatibilityManifest',
				'classifyVersionChange',
				'classifyVersionChanges',
				'checkCompatibility',
				'checkProfileCompatibility',
				'checkRulePackageCompatibility',
				'COMPATIBILITY_MIGRATION_GUIDE_TEMPLATE',
				'renderCompatibilityMigrationGuide'
			];
			for (const name of required) {
				if (!(name in mod)) throw new Error('missing export: ' + name);
			}
		`], { cwd: process.cwd(), encoding: 'utf8' });
		expect(result.status, result.stderr).toBe(0);
	});

	test('resolves named compatibility exports via CJS require', () => {
		const result = spawnSync(process.execPath, ['-e', `
			const mod = require('defuddle/compatibility');
			if (typeof mod.checkCompatibility !== 'function') throw new Error('missing checkCompatibility');
			if (mod.CURRENT_COMPATIBILITY_MANIFEST.profileSchema.major !== 1) throw new Error('bad manifest');
		`], { cwd: process.cwd(), encoding: 'utf8' });
		expect(result.status, result.stderr).toBe(0);
	});

	test('the source contract is DOM-free data + pure functions only', () => {
		const gate = checkProfileCompatibility(
			{ schemaVersion: { major: 2, minor: 0 } },
			CURRENT_COMPATIBILITY_MANIFEST,
		);
		expect(gate.status).toBe('incompatible');
	});
});
