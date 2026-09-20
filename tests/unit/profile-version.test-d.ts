import {
	checkProfileSchemaVersion,
	PROFILE_SCHEMA_VERSION,
	serializeProfileValidationIssue,
	validateDocumentProfile,
	validateProfileNode,
	type ProfileSchemaCompatibility,
	type ProfileSchemaVersion,
	type ProfileValidationLimits
} from '../../src/profile/validation/validator';

const version: ProfileSchemaVersion = PROFILE_SCHEMA_VERSION;
const compatibility: ProfileSchemaCompatibility = checkProfileSchemaVersion(version);
const limits: ProfileValidationLimits = { maxDepth: 8, maxNodes: 100 };
void compatibility;
void validateProfileNode({});
void validateDocumentProfile({}, limits);
void serializeProfileValidationIssue({ code: 'invalid-kind', path: '$/kind', message: 'bad' });

// @ts-expect-error Schema versions are numeric pairs, not strings.
const invalidVersion: ProfileSchemaVersion = { major: '1', minor: 0 };
void invalidVersion;

// @ts-expect-error Validation limits are numeric.
const invalidLimits: ProfileValidationLimits = { maxNodes: 'many' };
void invalidLimits;
