/**
 * RFC-5303 Story A — compatibility manifest.
 *
 * Pure, DOM-free version-contract data: the engine's independently versioned
 * dimensions (package SemVer, Profile schema range, handler/rule ABI numbers,
 * exporter capability version) plus a fail-closed constructor/parser/serializer
 * pair. Unknown fields, malformed SemVer, and out-of-range Profile majors are
 * rejected; every produced value is deeply frozen and serializes in a fixed
 * field order.
 *
 * Module constraints: no DOM, no host globals, no runtime package deps.
 */

/** Semver-shaped package version string (`major.minor.patch`). */
export type PackageVersion = string;

/** Profile schema version range supported by this engine build. */
export interface ProfileSchemaRange {
	readonly major: number;
	readonly minor: number;
	readonly minCompatibleMinor: number;
}

/** Exporter capability schema version. */
export interface ExporterCapabilityVersion {
	readonly major: number;
	readonly minor: number;
}

/** The compatibility manifest: one entry per independently versioned dimension. */
export interface CompatibilityManifest {
	readonly packageVersion: PackageVersion;
	readonly profileSchema: ProfileSchemaRange;
	readonly handlerAbi: number;
	readonly ruleCompilerAbi: number;
	readonly ruleEngineAbi: number;
	readonly exporterCapabilityVersion: ExporterCapabilityVersion;
}

/** Stable field order used by both validation and serialization. */
export const COMPATIBILITY_MANIFEST_FIELDS: readonly (keyof CompatibilityManifest)[] =
	Object.freeze([
		'packageVersion',
		'profileSchema',
		'handlerAbi',
		'ruleCompilerAbi',
		'ruleEngineAbi',
		'exporterCapabilityVersion',
	]);

/** Closed set of manifest construction failure reasons. */
export type CompatibilityManifestErrorReason =
	| 'invalid-json'
	| 'not-an-object'
	| 'undeclared-field'
	| 'invalid-package-version'
	| 'invalid-profile-schema'
	| 'unsupported-profile-major'
	| 'invalid-abi'
	| 'invalid-exporter-capability-version';

export interface CompatibilityManifestError {
	readonly reason: CompatibilityManifestErrorReason;
	readonly message: string;
}

export type CompatibilityManifestResult =
	| { readonly ok: true; readonly value: CompatibilityManifest }
	| { readonly ok: false; readonly error: CompatibilityManifestError };

/** The current engine build's manifest (deeply frozen). */
export const CURRENT_COMPATIBILITY_MANIFEST: CompatibilityManifest = deepFreeze({
	packageVersion: '0.19.4',
	profileSchema: { major: 1, minor: 0, minCompatibleMinor: 0 },
	handlerAbi: 1,
	ruleCompilerAbi: 1,
	ruleEngineAbi: 1,
	exporterCapabilityVersion: { major: 1, minor: 0 },
});

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SUPPORTED_PROFILE_MAJOR = 1;

function fail(
	reason: CompatibilityManifestErrorReason,
	message: string,
): CompatibilityManifestResult {
	return Object.freeze({ ok: false, error: Object.freeze({ reason, message }) });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonNegativeInt(
	value: unknown,
): number | undefined {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		return undefined;
	}
	return value;
}

function deepFreeze<T>(value: T): T {
	if (isPlainObject(value)) {
		for (const key of Object.keys(value)) {
			deepFreeze(value[key]);
		}
	}
	return Object.freeze(value);
}

/**
 * Construct a compatibility manifest from untrusted input. Rejects unknown
 * fields, malformed package SemVer, out-of-range or malformed Profile schema
 * ranges, and non-integer ABI numbers. Returns a deeply frozen manifest.
 */
export function createCompatibilityManifest(
	input: unknown,
): CompatibilityManifestResult {
	if (!isPlainObject(input)) {
		return fail('not-an-object', 'manifest input must be a plain object');
	}

	for (const key of Object.keys(input)) {
		if (!(COMPATIBILITY_MANIFEST_FIELDS as readonly string[]).includes(key)) {
			return fail(
				'undeclared-field',
				`unknown manifest field "${key}" — field set is closed`,
			);
		}
	}

	const packageVersion = input['packageVersion'];
	if (
		typeof packageVersion !== 'string' ||
		!SEMVER_RE.test(packageVersion)
	) {
		return fail(
			'invalid-package-version',
			'packageVersion must be a strict major.minor.patch SemVer string',
		);
	}

	const rawProfile = input['profileSchema'];
	if (!isPlainObject(rawProfile)) {
		return fail(
			'invalid-profile-schema',
			'profileSchema must be an object with major/minor/minCompatibleMinor',
		);
	}
	const profileMajor = readNonNegativeInt(rawProfile['major']);
	const profileMinor = readNonNegativeInt(rawProfile['minor']);
	const profileMinMinor = readNonNegativeInt(rawProfile['minCompatibleMinor']);
	if (
		profileMajor === undefined ||
		profileMinor === undefined ||
		profileMinMinor === undefined
	) {
		return fail(
			'invalid-profile-schema',
			'profileSchema versions must be non-negative integers',
		);
	}
	if (profileMajor > SUPPORTED_PROFILE_MAJOR) {
		return fail(
			'unsupported-profile-major',
			`profileSchema major ${profileMajor} is newer than this engine understands (${SUPPORTED_PROFILE_MAJOR})`,
		);
	}
	if (profileMinMinor > profileMinor) {
		return fail(
			'invalid-profile-schema',
			'profileSchema minCompatibleMinor must not exceed minor',
		);
	}

	const handlerAbi = readNonNegativeInt(input['handlerAbi']);
	if (handlerAbi === undefined) {
		return fail('invalid-abi', 'handlerAbi must be a non-negative integer ABI number');
	}
	const ruleCompilerAbi = readNonNegativeInt(input['ruleCompilerAbi']);
	if (ruleCompilerAbi === undefined) {
		return fail('invalid-abi', 'ruleCompilerAbi must be a non-negative integer ABI number');
	}
	const ruleEngineAbi = readNonNegativeInt(input['ruleEngineAbi']);
	if (ruleEngineAbi === undefined) {
		return fail('invalid-abi', 'ruleEngineAbi must be a non-negative integer ABI number');
	}

	const rawExporter = input['exporterCapabilityVersion'];
	if (!isPlainObject(rawExporter)) {
		return fail(
			'invalid-exporter-capability-version',
			'exporterCapabilityVersion must be an object with major/minor',
		);
	}
	const exporterMajor = readNonNegativeInt(rawExporter['major']);
	const exporterMinor = readNonNegativeInt(rawExporter['minor']);
	if (exporterMajor === undefined || exporterMinor === undefined) {
		return fail(
			'invalid-exporter-capability-version',
			'exporterCapabilityVersion versions must be non-negative integers',
		);
	}

	return {
		ok: true,
		value: deepFreeze({
			packageVersion,
			profileSchema: {
				major: profileMajor,
				minor: profileMinor,
				minCompatibleMinor: profileMinMinor,
			},
			handlerAbi,
			ruleCompilerAbi,
			ruleEngineAbi,
			exporterCapabilityVersion: {
				major: exporterMajor,
				minor: exporterMinor,
			},
		}),
	};
}

/**
 * Serialize a manifest with a fixed field order. Deterministic for equal
 * manifests.
 */
export function serializeCompatibilityManifest(
	manifest: CompatibilityManifest,
): string {
	return (
		'{' +
		`"packageVersion":${JSON.stringify(manifest.packageVersion)},` +
		`"profileSchema":{"major":${manifest.profileSchema.major},"minor":${manifest.profileSchema.minor},"minCompatibleMinor":${manifest.profileSchema.minCompatibleMinor}},` +
		`"handlerAbi":${manifest.handlerAbi},` +
		`"ruleCompilerAbi":${manifest.ruleCompilerAbi},` +
		`"ruleEngineAbi":${manifest.ruleEngineAbi},` +
		`"exporterCapabilityVersion":{"major":${manifest.exporterCapabilityVersion.major},"minor":${manifest.exporterCapabilityVersion.minor}}` +
		'}'
	);
}

/**
 * Parse and validate a serialized manifest. Malformed JSON fails closed with
 * reason `invalid-json`; everything else is validated by
 * {@link createCompatibilityManifest}.
 */
export function parseCompatibilityManifest(
	serialized: string,
): CompatibilityManifestResult {
	let parsed: unknown;
	try {
		parsed = JSON.parse(serialized);
	} catch {
		return fail('invalid-json', 'manifest input is not valid JSON');
	}
	return createCompatibilityManifest(parsed);
}
