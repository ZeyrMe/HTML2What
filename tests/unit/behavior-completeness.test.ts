import { describe, expect, test } from 'vitest';
import {
	CANONICALIZER_PLACEHOLDER,
	EXPORTER_CAPABILITY_PLACEHOLDER,
	PROFILE_VALIDATOR_MODULE,
	buildBehaviorContract,
	buildInitialBehaviorContract,
	buildInitialBehaviorContractEntries,
	initialBehaviorContract
} from '../../src/profile/behaviors/contract';
import { initialBehaviorRegistry } from '../../src/profile/behaviors/registry';
import type { BehaviorContractEntry } from '../../src/profile/behaviors/contract';

function copyEntry(source: BehaviorContractEntry): BehaviorContractEntry {
	return {
		behaviorId: source.behaviorId,
		profileKind: source.profileKind,
		validatorMapping: { ...source.validatorMapping },
		canonicalizerStatus: source.canonicalizerStatus,
		exporterCapabilityStatus: source.exporterCapabilityStatus,
		testRefs: [...source.testRefs]
	};
}

function replaceRuntimeField(
	entry: BehaviorContractEntry,
	field: keyof BehaviorContractEntry,
	value: unknown
): BehaviorContractEntry {
	const copy = copyEntry(entry);
	Object.defineProperty(copy, field, {
		configurable: true,
		enumerable: true,
		writable: true,
		value
	});
	return copy;
}

function entryAt(index: number): BehaviorContractEntry {
	const entry = buildInitialBehaviorContractEntries()[index];
	if (entry === undefined) throw new Error(`missing behavior contract entry at index ${index}`);
	return entry;
}

function issueCodes(entries: readonly BehaviorContractEntry[]): readonly string[] {
	const result = buildBehaviorContract(entries, initialBehaviorRegistry);
	return result.ok ? [] : result.issues.map((issue) => issue.code);
}

describe('RFC-3201 Story C behavior completeness contract', () => {
	test('builds a frozen, deterministic contract for all initial behaviors', () => {
		const result = buildInitialBehaviorContract();
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		expect(result.contract.entries).toEqual(initialBehaviorContract.entries);
		expect(result.contract.entries.map((entry) => entry.behaviorId)).toEqual(
			[...result.contract.entries].map((entry) => entry.behaviorId).sort()
		);
		expect(Object.isFrozen(result.contract)).toBe(true);
		expect(Object.isFrozen(result.contract.entries)).toBe(true);
		expect(Object.isFrozen(result.contract.entries[0])).toBe(true);
		expect(Object.isFrozen(result.contract.entries[0]?.validatorMapping)).toBe(true);
		expect(Object.isFrozen(result.contract.entries[0]?.testRefs)).toBe(true);
		expect(result.contract.entries.every((entry) => entry.validatorMapping.module === PROFILE_VALIDATOR_MODULE)).toBe(true);
		expect(result.contract.entries.every((entry) => entry.canonicalizerStatus === CANONICALIZER_PLACEHOLDER)).toBe(true);
		expect(result.contract.entries.every((entry) => entry.exporterCapabilityStatus === EXPORTER_CAPABILITY_PLACEHOLDER)).toBe(true);
	});

	test('fails closed for missing, duplicate, and unknown behavior entries', () => {
		const entries = buildInitialBehaviorContractEntries();
		expect(issueCodes(entries.slice(1))).toContain('missing-behavior');
		expect(issueCodes([...entries, copyEntry(entryAt(0))])).toContain('duplicate-behavior');
		expect(issueCodes([
			replaceRuntimeField(entryAt(0), 'behaviorId', 'behavior.not-registered.default'),
			...entries.slice(1)
		])).toContain('unknown-behavior');
	});

	test('fails closed for missing cross-module bindings and malformed test references', () => {
		expect(issueCodes([replaceRuntimeField(entryAt(0), 'validatorMapping', undefined), ...buildInitialBehaviorContractEntries().slice(1)])).toContain('missing-validator-mapping');
		expect(issueCodes([replaceRuntimeField(entryAt(0), 'canonicalizerStatus', ''), ...buildInitialBehaviorContractEntries().slice(1)])).toContain('missing-canonicalizer-placeholder');
		expect(issueCodes([replaceRuntimeField(entryAt(0), 'exporterCapabilityStatus', ''), ...buildInitialBehaviorContractEntries().slice(1)])).toContain('missing-capability-placeholder');
		expect(issueCodes([replaceRuntimeField(entryAt(0), 'testRefs', ['not-a-test']), ...buildInitialBehaviorContractEntries().slice(1)])).toContain('invalid-test-ref');
	});

	test('rejects a manifest kind that disagrees with the registered behavior', () => {
		const mismatchedKind = replaceRuntimeField(entryAt(0), 'profileKind', 'paragraph');
		expect(issueCodes([mismatchedKind, ...buildInitialBehaviorContractEntries().slice(1)])).toContain('profile-kind-mismatch');
	});

	test('rejects a validator mapping kind that disagrees with the manifest kind', () => {
		const mismatchedValidator = replaceRuntimeField(entryAt(0), 'validatorMapping', {
			module: PROFILE_VALIDATOR_MODULE,
			kind: 'paragraph'
		});
		expect(issueCodes([mismatchedValidator, ...buildInitialBehaviorContractEntries().slice(1)])).toContain('validator-kind-mismatch');
	});
});
