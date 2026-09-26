/**
 * RFC-6201 Story D-1 — legacy response type retirement (narrow cleanup).
 *
 * The legacy `DefuddleResponse` interface is removed from src/types.ts and
 * the internal `DefuddleMetadata` type is renamed to `ExtractionMetadata`, and
 * `DefuddleOptions` is renamed to `ExtractionOptions` (narrow naming closeout).
 * Follow-up closeout: the legacy `DebugInfo`/`DebugRemoval` projection types
 * are also retired; removal snapshots now use the canonical
 * `RemovalSnapshotEntry` (aliased as `CanonicalStageRemoval`).
 * This must not change runtime behavior: `MetadataExtractor.extract` keeps
 * its shape, and `MetaTagItem` / `ExtractionOptions` remain untouched.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const SRC_ROOT = join(__dirname, '../../src');

const typesSource = readFileSync(join(SRC_ROOT, 'types.ts'), 'utf8');
const metadataSource = readFileSync(join(SRC_ROOT, 'metadata.ts'), 'utf8');

describe('RFC-6201 Story D-1: legacy response type retirement', () => {
	test('src/types.ts no longer defines DefuddleResponse or DefuddleMetadata', () => {
		expect(typesSource).not.toMatch(/interface\s+DefuddleResponse\b/);
		expect(typesSource).not.toMatch(/type\s+DefuddleResponse\b/);
		expect(typesSource).not.toMatch(/interface\s+DefuddleMetadata\b/);
		expect(typesSource).not.toMatch(/type\s+DefuddleMetadata\b/);
	});

	test('src/types.ts defines the renamed ExtractionMetadata and keeps adjacent contracts', () => {
		expect(typesSource).toMatch(/export\s+interface\s+ExtractionMetadata\s*\{/);
		// Untouched in this batch:
		expect(typesSource).toMatch(/export\s+interface\s+MetaTagItem\s*\{/);
		// Renamed in the D-1 naming closeout batch:
		expect(typesSource).toMatch(/export\s+interface\s+ExtractionOptions\s*\{/);
		expect(typesSource).not.toMatch(/interface\s+DefuddleOptions\b/);
		expect(typesSource).not.toMatch(/type\s+DefuddleOptions\b/);
	});

	test('src/types.ts no longer defines the legacy DebugInfo/DebugRemoval projection', () => {
		expect(typesSource).not.toMatch(/interface\s+DebugInfo\b/);
		expect(typesSource).not.toMatch(/interface\s+DebugRemoval\b/);
	});

	test('removal snapshots use the canonical RemovalSnapshotEntry terminology', () => {
		expect(typesSource).toMatch(/export\s+interface\s+RemovalSnapshotEntry\s*\{/);
		const contractsSource = readFileSync(
			join(SRC_ROOT, 'application/contracts/canonical-extraction.ts'),
			'utf8'
		);
		expect(contractsSource).toMatch(
			/export\s+type\s+CanonicalStageRemoval\s*=\s*RemovalSnapshotEntry/
		);
		const sinkSource = readFileSync(
			join(SRC_ROOT, 'diagnostics/removal-sink.ts'),
			'utf8'
		);
		expect(sinkSource).toMatch(/snapshot\(\):\s*readonly\s+RemovalSnapshotEntry\[\]/);
		expect(sinkSource).not.toMatch(/DebugRemoval/);
		expect(sinkSource).not.toMatch(/DebugInfo/);
	});

	test('src/metadata.ts references ExtractionMetadata and no legacy metadata type', () => {
		expect(metadataSource).toMatch(/ExtractionMetadata/);
		expect(metadataSource).not.toMatch(/DefuddleMetadata/);
		expect(metadataSource).not.toMatch(/DefuddleResponse/);
	});
});
