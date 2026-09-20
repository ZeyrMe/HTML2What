import {
	validateProfileGlobalInvariants,
	type ProfileGlobalContext,
	type ProfileValidationIssueCode
} from '../../src/profile/validation/validator';

const context: ProfileGlobalContext = { footnoteDefinitionIds: ['fn1'] };
const issues = validateProfileGlobalInvariants({ content: { kind: 'document', id: 'n1', children: [] } }, context);
void issues;

const code: ProfileValidationIssueCode = 'duplicate-node-id';
void code;

// @ts-expect-error Context ids are readonly strings, not arbitrary objects.
const invalidContext: ProfileGlobalContext = { footnoteDefinitionIds: [{ id: 'fn1' }] };
void invalidContext;
