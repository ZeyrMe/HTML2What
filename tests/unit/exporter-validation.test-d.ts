import type { ValidatedDocumentProfile } from '../../src/exporters/contracts';
import {
	validateExporterOptions,
	validateExporterProfile,
	type ExporterProfileValidationResult
} from '../../src/profile/validation/exporter';
import type { DocumentProfile } from '../../src/profile/document';

const result: ExporterProfileValidationResult = validateExporterProfile({});
void result;

const options = validateExporterOptions({});
void options;

declare const profile: DocumentProfile;
// @ts-expect-error Unvalidated profiles cannot be passed to an exporter port.
const invalidProfile: ValidatedDocumentProfile = profile;
void invalidProfile;
void profile;
