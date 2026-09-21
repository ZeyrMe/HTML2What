import type {
	ExporterOptions,
	NormalizedHtml,
	ValidatedDocumentProfile
} from '../../src/exporters/contracts';
import type { DocumentProfile } from '../../src/profile/document';
import { createNormalizedHtml } from '../../src/exporters/contracts';

const normalized: NormalizedHtml = createNormalizedHtml('<article></article>');
void normalized;

// @ts-expect-error Plain strings must not satisfy the normalized HTML brand.
const invalid: NormalizedHtml = '<article></article>';
void invalid;

declare const validated: ValidatedDocumentProfile;

const validOptions: ExporterOptions = {
	common: { failurePolicy: 'fail' },
	formats: { markdown: { flavor: 'legacy-markdown' } }
};
void validOptions;

declare const unvalidatedProfile: DocumentProfile;

// @ts-expect-error A plain DocumentProfile must not satisfy the validated brand.
const unvalidated: ValidatedDocumentProfile = unvalidatedProfile;
void unvalidated;

// @ts-expect-error Unknown formats must be rejected by the closed option namespace.
const unknownFormat: ExporterOptions = { formats: { html: {} } };
void unknownFormat;

// @ts-expect-error Unknown failure policy values are not part of the closed set.
const unknownPolicy: ExporterOptions = { common: { failurePolicy: 'repair' } };
void unknownPolicy;

void validated;
