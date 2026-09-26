/**
 * RFC-6201 Story C: fail-closed application boundary contract tests.
 *
 * The application extraction boundary (src/application/extract.ts) projects
 * the five-stage export payload onto the canonical extraction result. The
 * boundary must be fail-closed: a stage payload that violates the closed
 * `CanonicalStageExport` contract throws the structured
 * `CanonicalStageContractError` instead of being projected onto a malformed
 * success result, and a valid payload is projected onto a frozen, closed-set
 * success member.
 */
import { describe, expect, test } from 'vitest';
import { assembleCanonicalExtractionResult } from '../../src/application/extract';
import { CanonicalStageContractError } from '../../src/application/errors';
import {
	isCanonicalExtractionResult,
	type CanonicalStageExport,
} from '../../src/application/contracts/canonical-extraction';

const validStage: CanonicalStageExport = {
	contentHtml: '<p>hello world</p>',
	metadata: {
		title: 'Title',
		description: 'Description',
		author: 'Author',
		published: '2026-01-01',
		site: 'example.com',
		language: 'en',
	},
	observability: {
		wordCount: 2,
		parseMs: 5,
	},
};

describe('application boundary: canonical stage projection (fail-closed)', () => {
	test('projects a valid stage payload onto a frozen canonical success member', () => {
		const result = assembleCanonicalExtractionResult(validStage);
		expect(isCanonicalExtractionResult(result)).toBe(true);
		expect(result.status).toBe('success');
		expect(Object.isFrozen(result)).toBe(true);
		if (result.status !== 'success') throw new Error('unreachable');
		expect(result.contentHtml).toBe('<p>hello world</p>');
		expect(result.metadata).toEqual({
			title: 'Title',
			description: 'Description',
			author: 'Author',
			published: '2026-01-01',
			site: 'example.com',
		});
		// The stage-only `language` field never leaks into the result metadata.
		expect(Object.keys(result.metadata)).not.toContain('language');
		expect(result.timing).toEqual({ parseMs: 5 });
	});

	test('rejects an unknown stage field with CanonicalStageContractError', () => {
		const invalid = { ...validStage, content: validStage.contentHtml };
		expect(() => assembleCanonicalExtractionResult(invalid)).toThrow(CanonicalStageContractError);
		expect(() => assembleCanonicalExtractionResult(invalid)).toThrow(
			/invalid-stage-export/,
		);
	});

	test('rejects a non-string contentHtml with CanonicalStageContractError', () => {
		const invalid = { ...validStage, contentHtml: 42 };
		expect(() => assembleCanonicalExtractionResult(invalid)).toThrow(CanonicalStageContractError);
	});

	test('rejects an open metadata shape with CanonicalStageContractError', () => {
		const invalid = {
			...validStage,
			metadata: { ...validStage.metadata, wordCount: 2 },
		};
		expect(() => assembleCanonicalExtractionResult(invalid)).toThrow(CanonicalStageContractError);
	});

	test('rejects a non-finite word count with CanonicalStageContractError', () => {
		const invalid = {
			...validStage,
			observability: { wordCount: Number.POSITIVE_INFINITY, parseMs: 5 },
		};
		expect(() => assembleCanonicalExtractionResult(invalid)).toThrow(CanonicalStageContractError);
	});

	test('CanonicalStageContractError carries the closed code and engine-neutral name', () => {
		const error = new CanonicalStageContractError('detail');
		expect(error.name).toBe('CanonicalStageContractError');
		expect(error.code).toBe('invalid-stage-export');
		expect(error.message).toBe('canonical-stage invalid-stage-export: detail');
	});
});
