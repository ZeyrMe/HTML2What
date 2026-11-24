import type { ValidatedDocumentProfile } from '../../src/exporters/contracts';
import {
	validateExporterOptions,
} from '../../src/api/export-validation';
import { validateProfile, type ProfileValidationResult } from '../../src/profile/validation/validated-profile';
import type { DocumentProfile } from '../../src/profile/document';

const result: ProfileValidationResult = validateProfile({});
void result;

const options = validateExporterOptions({});
void options;

declare const profile: DocumentProfile;
// @ts-expect-error Unvalidated profiles cannot be passed to an exporter port.
const invalidProfile: ValidatedDocumentProfile = profile;
void invalidProfile;
void profile;
