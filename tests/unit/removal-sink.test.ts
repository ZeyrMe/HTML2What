import { describe, expect, test } from 'vitest';
import type { CanonicalStageRemoval } from '../../src/application/contracts/canonical-extraction';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import type { RemovalSnapshotEntry } from '../../src/types';
import { parseDocument } from '../helpers';

describe('RFC-6201 removal diagnostics canonical snapshot contract', () => {
	test('snapshot entries use the canonical RemovalSnapshotEntry shape', () => {
		const doc = parseDocument(
			`<!doctype html><html><body><div class="ads">clutter</div></body></html>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		sink.record(doc.querySelector('.ads')!, {
			step: 'removeBySelector',
			selector: '.ads'
		});

		const snapshot = sink.snapshot();
		expect(snapshot).toHaveLength(1);
		expect(snapshot[0]).toEqual({
			step: 'removeBySelector',
			selector: '.ads',
			text: 'clutter',
			path: 'html > body > div.ads'
		});
		// Undefined optional fields are omitted, never emitted as undefined.
		expect('reason' in snapshot[0]!).toBe(false);
		expect(Object.keys(snapshot[0]!).sort()).toEqual([
			'path',
			'selector',
			'step',
			'text'
		]);
	});

	test('RemovalSnapshotEntry is structurally the CanonicalStageRemoval type', () => {
		const entry: RemovalSnapshotEntry = {
			step: 'removeBySelector',
			text: 'clutter',
			path: 'html > body > div.ads'
		};
		const canonical: CanonicalStageRemoval = entry;
		expect(canonical.step).toBe('removeBySelector');
	});

	test('disabled sink stays inert', () => {
		const doc = parseDocument(
			`<!doctype html><html><body><div class="ads">clutter</div></body></html>`
		);
		const sink = createRemovalDiagnosticsSink(false);
		sink.record(doc.querySelector('.ads')!, {
			step: 'removeBySelector'
		});
		expect(sink.size()).toBe(0);
		expect(sink.snapshot()).toEqual([]);
	});
});
