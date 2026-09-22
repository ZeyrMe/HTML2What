import { describe, expect, test } from 'vitest';
import {
	checkCompatibility,
	checkProfileCompatibility,
	checkRulePackageCompatibility,
	CURRENT_COMPATIBILITY_MANIFEST
} from '../../src/public/compatibility';

const current = CURRENT_COMPATIBILITY_MANIFEST;

describe('RFC-5303 Story C compatibility gate', () => {
	test('accepts current and older compatible Profile minors before validation', () => {
		const currentProfile = { schemaVersion: { major: current.profileSchema.major, minor: current.profileSchema.minor } };
		expect(checkProfileCompatibility(currentProfile, current)).toMatchObject({ status: 'compatible' });
		const olderProfile = { schemaVersion: { major: current.profileSchema.major, minor: current.profileSchema.minor - 0 } };
		expect(checkProfileCompatibility(olderProfile, current)).toMatchObject({ status: 'compatible' });
	});

	test('rejects future Profile majors and minors with stable codes', () => {
		const major = checkProfileCompatibility({ schemaVersion: { major: current.profileSchema.major + 1, minor: 0 } }, current);
		expect(major).toMatchObject({ status: 'incompatible', error: { code: 'profile-major-unsupported' } });
		const minor = checkProfileCompatibility({ schemaVersion: { major: current.profileSchema.major, minor: current.profileSchema.minor + 1 } }, current);
		expect(minor).toMatchObject({ status: 'incompatible', error: { code: 'profile-minor-unsupported' } });
	});

	test('rejects handler and rule compiler ABI mismatches before loading', () => {
		const handler = checkRulePackageCompatibility({ handlerAbi: current.handlerAbi + 1, ruleCompilerAbi: current.ruleCompilerAbi, ruleEngineAbi: current.ruleEngineAbi }, current);
		expect(handler).toMatchObject({ status: 'incompatible', error: { code: 'handler-abi-mismatch' } });
		const compiler = checkRulePackageCompatibility({ handlerAbi: current.handlerAbi, ruleCompilerAbi: current.ruleCompilerAbi + 1, ruleEngineAbi: current.ruleEngineAbi }, current);
		expect(compiler).toMatchObject({ status: 'incompatible', error: { code: 'rule-compiler-abi-mismatch' } });
	});

	test('dispatches serialized Profile and rule package inputs through one fail-closed gate', () => {
		expect(checkCompatibility({ kind: 'profile', value: JSON.stringify({ schemaVersion: current.profileSchema }) }, current)).toMatchObject({ status: 'compatible' });
		expect(checkCompatibility({ kind: 'rule-package', value: JSON.stringify({ handlerAbi: current.handlerAbi, ruleCompilerAbi: current.ruleCompilerAbi, ruleEngineAbi: current.ruleEngineAbi }) }, current)).toMatchObject({ status: 'compatible' });
		const unknown = checkCompatibility({ kind: 'future-kind', value: '{}' } as never, current);
		expect(unknown).toMatchObject({ status: 'incompatible', error: { code: 'input-kind-unsupported' } });
	});

	test('never throws for hostile runtime input', () => {
		const hostile: readonly unknown[] = [null, 1, [], { value: '{}' }];
		for (const value of hostile) {
			expect(() => checkCompatibility(value as never, current)).not.toThrow();
			expect(checkCompatibility(value as never, current)).toMatchObject({
				status: 'incompatible',
				error: { code: 'input-kind-unsupported' }
			});
		}
	});
});
