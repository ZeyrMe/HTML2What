import { createDocumentProfile } from '../../src/profile/document';
import type { DocumentProfile } from '../../src/profile/document';
import type { FootnoteDefinition } from '../../src/profile/references';
import type { ProfileNode } from '../../src/profile/nodes';
import {
	validateProfile,
	type ValidatedDocumentProfile
} from '../../src/profile/validation/validated-profile';

/** Build the branded profile required by exporter renderers in contract tests. */
export function validatedProfile(
	content: ProfileNode,
	footnotes?: readonly FootnoteDefinition[]
): ValidatedDocumentProfile {
	const base = createDocumentProfile({ claims: [] }, content);
	const candidate: DocumentProfile =
		footnotes === undefined ? base : { ...base, footnotes };
	const result = validateProfile(candidate);
	if (result.status === 'failure') {
		throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
	}
	return result.profile;
}
