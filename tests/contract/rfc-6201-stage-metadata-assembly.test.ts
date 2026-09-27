/** RFC-6201 Story B: canonical stage metadata assembly extracted from ExtractionSession. */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	assembleCanonicalStageMetadata,
	type CanonicalStageMetadataAssembly,
	type ExtractionMetadataSnapshot,
} from '../../src/application/canonical-stage-metadata';
import {
	CANONICAL_STAGE_INPUT_METADATA_FIELDS,
	isCanonicalStageInputMetadata,
} from '../../src/stages/canonical-input';

const baseSnapshot: ExtractionMetadataSnapshot = {
	title: 'Title',
	description: 'Description',
	author: 'Author',
	published: '2026-01-01',
	site: 'Example',
	language: 'en',
	image: 'https://example.test/cover.png',
};

describe('RFC-6201 canonical stage metadata assembly (application helper)', () => {
	test('projects exactly the closed seven-field canonical stage view', () => {
		const assembly = assembleCanonicalStageMetadata(baseSnapshot);
		expect(Object.keys(assembly.stageMetadata).sort()).toEqual(
			[...CANONICAL_STAGE_INPUT_METADATA_FIELDS].sort(),
		);
		expect(isCanonicalStageInputMetadata(assembly.stageMetadata)).toBe(true);
		expect(assembly.stageMetadata).toEqual(baseSnapshot);
		// Legacy metadata fields on the source never leak into the stage view.
		const tainted = { ...baseSnapshot, domain: 'example.test', wordCount: 5 } as never;
		const taintedAssembly = assembleCanonicalStageMetadata(tainted as ExtractionMetadataSnapshot);
		expect(Object.keys(taintedAssembly.stageMetadata)).toHaveLength(7);
		expect(isCanonicalStageInputMetadata(taintedAssembly.stageMetadata)).toBe(true);
	});

	test('stage metadata is a value snapshot; later source mutations do not alter it', () => {
		const snapshot: ExtractionMetadataSnapshot = { ...baseSnapshot };
		const assembly = assembleCanonicalStageMetadata(snapshot);
		snapshot.title = 'Changed';
		snapshot.image = 'https://example.test/other.png';
		expect(assembly.stageMetadata.title).toBe('Title');
		expect(assembly.stageMetadata.image).toBe(baseSnapshot.image);
	});

	test('cover-image bridge is seeded from the snapshot and only commit mutates it', () => {
		const snapshot: ExtractionMetadataSnapshot = { ...baseSnapshot };
		const assembly = assembleCanonicalStageMetadata(snapshot);
		expect(assembly.coverImage.current).toBe(baseSnapshot.image);
		// Bridge mutation alone never touches the cached snapshot...
		assembly.coverImage.current = 'https://example.test/hero@2x.png';
		expect(snapshot.image).toBe(baseSnapshot.image);
		// ...only the explicit historical commit performs the in-place write-back.
		assembly.commitCoverImageUpgrade();
		expect(snapshot.image).toBe('https://example.test/hero@2x.png');
		// Commit reflects the latest bridge value (historical in-place upgrade).
		assembly.coverImage.current = 'https://example.test/hero@3x.png';
		assembly.commitCoverImageUpgrade();
		expect(snapshot.image).toBe('https://example.test/hero@3x.png');
		// The committed upgrade never rewrites the frozen stage view of this attempt.
		expect(assembly.stageMetadata.image).toBe(baseSnapshot.image);
	});

	test('commit without a bridge mutation is a no-op on the snapshot', () => {
		const snapshot: ExtractionMetadataSnapshot = { ...baseSnapshot };
		const assembly: CanonicalStageMetadataAssembly = assembleCanonicalStageMetadata(snapshot);
		assembly.commitCoverImageUpgrade();
		expect(snapshot.image).toBe(baseSnapshot.image);
	});

	test('fail-closed: the runtime host layer no longer assembles the stage metadata inline', () => {
		const sessionSource = readFileSync(
			new URL('../../src/application/runtime-hosts.ts', import.meta.url),
			'utf8',
		);
		const attemptSource = readFileSync(
			new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url),
			'utf8',
		);
		expect(sessionSource).toContain('./canonical-stage-metadata');
		expect(sessionSource).not.toContain('title: metadata.title');
		expect(sessionSource).not.toContain('image: metadata.image');
		expect(sessionSource).not.toContain('coverImage.current');
		// RFC-6201 Story C: the one-shot commit is now owned by the canonical
		// stage-execution helper; the session only hands the callback through.
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		expect(attemptSource).toContain('assembleCanonicalAttemptInput');
		expect(attemptSource).toContain('attemptInput.commitCoverImageUpgrade');
		expect(sessionSource).not.toContain('attemptInput.commitCoverImageUpgrade();');
	});

	test('fail-closed: single projection implementation, internal to the application layer', () => {
		// The seven-field projection exists in exactly one production module.
		const helperSource = readFileSync(
			new URL('../../src/application/canonical-stage-metadata.ts', import.meta.url),
			'utf8',
		);
		expect(helperSource).toContain('title: metadata.title');
		const packageJson = JSON.parse(
			readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
		) as { exports: Record<string, unknown> };
		for (const entry of Object.values(packageJson.exports)) {
			expect(JSON.stringify(entry)).not.toContain('canonical-stage-metadata');
		}
	});
});
