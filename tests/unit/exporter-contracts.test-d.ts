import type { ExporterOptions, ValidatedDocumentProfile } from '../../src/exporters/contracts';
import type { DocumentProfile } from '../../src/profile/document';

declare const validated: ValidatedDocumentProfile;

const validOptions: ExporterOptions = {
	common: { failurePolicy: 'fail' },
	formats: { plain: { includeLinkUrls: true } }
};
void validOptions;

// @ts-expect-error The legacy markdown format namespace was removed (RFC-6101 Story C).
const legacyMarkdownFormat: ExporterOptions = { formats: { markdown: {} } };
void legacyMarkdownFormat;

declare const unvalidatedProfile: DocumentProfile;

// @ts-expect-error A plain DocumentProfile must not satisfy the validated brand.
const unvalidated: ValidatedDocumentProfile = unvalidatedProfile;
void unvalidated;

// @ts-expect-error Unknown formats must be rejected by the closed option namespace.
const unknownFormat: ExporterOptions = { formats: { pdf: {} } };
void unknownFormat;

// @ts-expect-error Unknown failure policy values are not part of the closed set.
const unknownPolicy: ExporterOptions = { common: { failurePolicy: 'repair' } };
void unknownPolicy;

void validated;
