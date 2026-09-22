/**
 * RFC-5303 Story C — compatibility gate.
 *
 * Fail-closed pre-validation checks for serialized/plain Profiles and rule
 * packages (compiled rule ABI triple) against a compatibility manifest.
 * Everything that can be rejected before the Profile validator or rule
 * runtime loads is rejected here, with stable error codes.
 *
 * Module constraints: pure functions over plain data; DOM-free, no host
 * globals, no runtime package deps.
 */

import type { CompatibilityManifest } from './manifest';

/** Stable closed set of gate error codes. */
export type CompatibilityErrorCode =
	| 'profile-major-unsupported'
	| 'profile-minor-unsupported'
	| 'profile-input-invalid'
	| 'handler-abi-mismatch'
	| 'rule-compiler-abi-mismatch'
	| 'rule-engine-abi-mismatch'
	| 'rule-package-input-invalid'
	| 'input-kind-unsupported'
	| 'input-json-invalid';

export interface CompatibilityError {
	readonly code: CompatibilityErrorCode;
	readonly message: string;
}

export type CompatibilityResult =
	| { readonly status: 'compatible' }
	| { readonly status: 'incompatible'; readonly error: CompatibilityError };

/** Input kinds the gate knows how to dispatch. */
export type CompatibilityInputKind = 'profile' | 'rule-package';

export interface CompatibilityInput {
	readonly kind: CompatibilityInputKind;
	readonly value: unknown;
}

function incompatible(
	code: CompatibilityErrorCode,
	message: string,
): CompatibilityResult {
	return Object.freeze({
		status: 'incompatible',
		error: Object.freeze({ code, message }),
	});
}

const COMPATIBLE: CompatibilityResult = Object.freeze({ status: 'compatible' });

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInt(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
		? value
		: undefined;
}

/**
 * Check a plain (or deserialized) Profile-shaped value against the manifest's
 * Profile schema range, before Profile validation runs. Future majors and
 * minors fail closed; minors below `minCompatibleMinor` fail closed too.
 */
export function checkProfileCompatibility(
	profile: unknown,
	manifest: CompatibilityManifest,
): CompatibilityResult {
	if (!isPlainObject(profile)) {
		return incompatible(
			'profile-input-invalid',
			'profile input must be an object with a schemaVersion',
		);
	}
	const schemaVersion = profile['schemaVersion'];
	if (!isPlainObject(schemaVersion)) {
		return incompatible(
			'profile-input-invalid',
			'profile schemaVersion must be an object with major/minor',
		);
	}
	const major = readInt(schemaVersion['major']);
	const minor = readInt(schemaVersion['minor']);
	if (major === undefined || minor === undefined) {
		return incompatible(
			'profile-input-invalid',
			'profile schemaVersion major/minor must be non-negative integers',
		);
	}

	const range = manifest.profileSchema;
	if (major !== range.major) {
		return incompatible(
			'profile-major-unsupported',
			`profile schema major ${major} is not supported (expected ${range.major})`,
		);
	}
	if (minor > range.minor) {
		return incompatible(
			'profile-minor-unsupported',
			`profile schema minor ${minor} is newer than supported (max ${range.minor})`,
		);
	}
	if (minor < range.minCompatibleMinor) {
		return incompatible(
			'profile-minor-unsupported',
			`profile schema minor ${minor} is older than the supported range (min ${range.minCompatibleMinor})`,
		);
	}
	return COMPATIBLE;
}

/**
 * Check a rule package's compiled ABI triple against the manifest, before the
 * rule runtime loads anything. Any ABI mismatch is incompatible (fail-closed),
 * as is a malformed package.
 */
export function checkRulePackageCompatibility(
	rulePackage: unknown,
	manifest: CompatibilityManifest,
): CompatibilityResult {
	if (!isPlainObject(rulePackage)) {
		return incompatible(
			'rule-package-input-invalid',
			'rule package input must be an object with handlerAbi/ruleCompilerAbi/ruleEngineAbi',
		);
	}
	const handlerAbi = readInt(rulePackage['handlerAbi']);
	const ruleCompilerAbi = readInt(rulePackage['ruleCompilerAbi']);
	const ruleEngineAbi = readInt(rulePackage['ruleEngineAbi']);
	if (
		handlerAbi === undefined ||
		ruleCompilerAbi === undefined ||
		ruleEngineAbi === undefined
	) {
		return incompatible(
			'rule-package-input-invalid',
			'rule package ABI fields must be non-negative integers',
		);
	}

	if (handlerAbi !== manifest.handlerAbi) {
		return incompatible(
			'handler-abi-mismatch',
			`handler ABI ${handlerAbi} does not match engine ABI ${manifest.handlerAbi}`,
		);
	}
	if (ruleCompilerAbi !== manifest.ruleCompilerAbi) {
		return incompatible(
			'rule-compiler-abi-mismatch',
			`rule compiler ABI ${ruleCompilerAbi} does not match engine ABI ${manifest.ruleCompilerAbi}`,
		);
	}
	if (ruleEngineAbi !== manifest.ruleEngineAbi) {
		return incompatible(
			'rule-engine-abi-mismatch',
			`rule engine ABI ${ruleEngineAbi} does not match engine ABI ${manifest.ruleEngineAbi}`,
		);
	}
	return COMPATIBLE;
}

/**
 * One fail-closed dispatch for all compatibility inputs. `value` may be a
 * serialized (JSON string) or plain Profile / rule package. Unknown kinds and
 * malformed JSON are rejected before any validator or runtime code runs.
 */
export function checkCompatibility(
	input: CompatibilityInput,
	manifest: CompatibilityManifest,
): CompatibilityResult {
	// Runtime guard: callers may pass hostile values that do not match the
	// declared `CompatibilityInput` shape. Fail closed instead of throwing.
	if (!isPlainObject(input) || typeof input['kind'] !== 'string') {
		return incompatible(
			'input-kind-unsupported',
			'compatibility input must be an object with a supported kind',
		);
	}
	const kind: unknown = input['kind'];
	let value: unknown = input['value'];
	if (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			return incompatible(
				'input-json-invalid',
				'compatibility input is not valid JSON',
			);
		}
	}

	switch (kind) {
		case 'profile':
			return checkProfileCompatibility(value, manifest);
		case 'rule-package':
			return checkRulePackageCompatibility(value, manifest);
		default:
			return incompatible(
				'input-kind-unsupported',
				`compatibility input kind "${String(input.kind)}" is not supported`,
			);
	}
}
