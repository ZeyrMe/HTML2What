import {
	validateDocumentProfile,
	validateProfileNode,
	type ProfileValidationIssue,
	type ProfileValidationIssueCode
} from '../../src/profile/validation/validator';

const input: unknown = { kind: 'text', id: 'n1', value: 'hello' };
const nodeIssues = validateProfileNode(input);
const profileIssues = validateDocumentProfile(input);
const readonlyIssues: readonly ProfileValidationIssue[] = nodeIssues;
void profileIssues;
void readonlyIssues;

const code: ProfileValidationIssueCode = 'invalid-kind';
void code;

// @ts-expect-error Validator results are immutable.
nodeIssues.push({ code: 'invalid-kind', path: '$', message: 'no' });

if (nodeIssues.length > 0) {
	const first = nodeIssues[0];
	if (first !== undefined) {
		const issueCode: ProfileValidationIssueCode = first.code;
		const issuePath: string = first.path;
		void issueCode;
		void issuePath;
		// @ts-expect-error Validation issue fields are readonly.
		first.path = '$/changed';
	}
}

// @ts-expect-error Issue codes are a closed, stable union.
const invalidCode: ProfileValidationIssueCode = 'unstable-code';
void invalidCode;
