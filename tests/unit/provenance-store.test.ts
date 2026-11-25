import { describe, expect, test } from 'vitest';
import { isRecord } from '../../src/utils/unknown';
import {
	createCanonicalProvenanceEntry,
	createProvenanceStore,
	MAX_PROVENANCE_ENTRIES,
	MAX_PROVENANCE_EVIDENCE_LENGTH,
	MAX_PROVENANCE_IDENTIFIER_LENGTH,
	MAX_PROVENANCE_LOCATION_LENGTH,
	serializeProvenanceEntry,
	type ProvenanceInput
} from '../../src/diagnostics/provenance';

const base: ProvenanceInput = {
	source: 'dom',
	stage: 'find',
	status: 'exact',
	selector: 'main.article',
	location: { kind: 'dom-path', value: 'html > body > main' },
	evidence: [{ kind: 'attribute', summary: 'data-defuddle=true', truncated: false }]
};

function expectDeeplyFrozen(value: unknown): void {
	expect(Object.isFrozen(value)).toBe(true);
	if (Array.isArray(value)) {
		for (const item of value) expectDeeplyFrozen(item);
	} else if (typeof value === 'object' && value !== null) {
		for (const child of Object.values(value)) expectDeeplyFrozen(child);
	}
}

describe('RFC-3302 Story A provenance store', () => {
	test('creates stable, frozen entries and deduplicates identical evidence', () => {
		const first = createCanonicalProvenanceEntry(base);
		const second = createCanonicalProvenanceEntry({ ...base, evidence: [...base.evidence!] });
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value.id).toBe(second.value.id);
		expect(first.value).toMatchObject({ kind: 'provenance', source: 'dom', stage: 'find', status: 'exact' });
		expectDeeplyFrozen(first.value);

		const left = createProvenanceStore();
		const right = createProvenanceStore();
		const leftRecord = left.record(base);
		const duplicate = left.record({ ...base });
		const rightRecord = right.record(base);
		expect(leftRecord).toEqual({ ok: true, id: first.value.id, deduplicated: false });
		expect(duplicate).toEqual({ ok: true, id: first.value.id, deduplicated: true });
		expect(rightRecord).toEqual({ ok: true, id: first.value.id, deduplicated: false });
		expect(left.snapshot()).toHaveLength(1);
	});

	test('serializes optional fields in stable order', () => {
		const result = createCanonicalProvenanceEntry({
			...base,
			ruleId: 'rule-1',
			handlerId: 'handler-1',
			selector: '#article'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(serializeProvenanceEntry(result.value)).toBe(
			`{"id":"${result.value.id}","kind":"provenance","source":"dom","stage":"find","status":"exact","ruleId":"rule-1","handlerId":"handler-1","selector":"#article","location":{"kind":"dom-path","value":"html > body > main"},"evidence":[{"kind":"attribute","summary":"data-defuddle=true","truncated":false}]}`
		);
	});

	test('redacts credentials and sensitive query fields and bounds summaries', () => {
		const longEvidence = 'x'.repeat(MAX_PROVENANCE_EVIDENCE_LENGTH + 20);
		const longIdentifier = `https://user:pass@example.com/${'i'.repeat(MAX_PROVENANCE_IDENTIFIER_LENGTH + 20)}`;
		const result = createCanonicalProvenanceEntry({
			...base,
			handlerId: longIdentifier,
			location: {
				kind: 'source-ref',
				value: 'https://user:pass@example.com/page?token=secret&keep=ok'
			},
			evidence: [{ kind: 'text', summary: `token=secret ${longEvidence}`, truncated: false }]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const serialized = serializeProvenanceEntry(result.value);
		expect(serialized).not.toContain('user:pass@');
		expect(serialized).not.toContain('token=secret');
		if (result.value.location === undefined || result.value.evidence?.[0] === undefined) return;
		expect(result.value.location.value).toContain('token=[redacted]');
		expect(result.value.evidence[0].truncated).toBe(true);
		expect(result.value.evidence[0].summary.length).toBe(MAX_PROVENANCE_EVIDENCE_LENGTH);
		expect(result.value.handlerId?.length).toBeLessThanOrEqual(MAX_PROVENANCE_IDENTIFIER_LENGTH);
		expect(result.value.handlerId).not.toContain('user:pass@');
		expect(result.value.location.value.length).toBeLessThanOrEqual(MAX_PROVENANCE_LOCATION_LENGTH);
	});

	test('rejects undeclared sensitive fields and malformed enum/evidence values', () => {
		const store = createProvenanceStore();
		const invalid: readonly unknown[] = [
			null,
			{ ...base, confidence: 0.5 },
			{ ...base, cause: new Error('secret') },
			{ ...base, stage: 'unknown' },
			{ ...base, status: 'partial' },
			{ ...base, evidence: Array.from({ length: 5 }, () => ({ kind: 'text', summary: 'x', truncated: false })) },
			{ ...base, evidence: [{ kind: 'text', summary: 42, truncated: false }] },
			{ ...base, evidence: [{ kind: 'text', summary: 'valid', truncated: 'yes' }] }
		];
		for (const input of invalid) {
			const result = store.record(input);
			expect(result.ok).toBe(false);
		}
		expect(store.size()).toBe(0);
		expect(store.invalidCount()).toBe(invalid.length);
	});

	test.each([MAX_PROVENANCE_EVIDENCE_LENGTH - 1, MAX_PROVENANCE_EVIDENCE_LENGTH, MAX_PROVENANCE_EVIDENCE_LENGTH + 1, 2048])('canonical evidence remains stable through repeated validation (length %s)', length => {
		const result = createCanonicalProvenanceEntry({
			...base,
			evidence: [{ kind: 'metadata', summary: 'x'.repeat(length), truncated: false }]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('expected canonical evidence');
		let current = result.value;
		for (let pass = 0; pass < 3; pass++) {
			const decoded: unknown = JSON.parse(serializeProvenanceEntry(current));
			if (!isRecord(decoded)) throw new Error('expected serialized provenance object');
			const { id: _id, kind: _kind, ...input } = decoded;
			const validated = createCanonicalProvenanceEntry(input);
			expect(validated).toEqual(result);
			if (!validated.ok) throw new Error('expected canonical round trip');
			current = validated.value;
		}
		expect(current.evidence?.[0]?.truncated).toBe(length > MAX_PROVENANCE_EVIDENCE_LENGTH);
	});

	test('keeps first-seen order and enforces the entry budget', () => {
		const store = createProvenanceStore();
		for (let index = 0; index < MAX_PROVENANCE_ENTRIES + 1; index += 1) {
			const result = store.record({
				...base,
				location: { kind: 'profile-path', value: `/content/${index}` }
			});
			expect(result.ok).toBe(index < MAX_PROVENANCE_ENTRIES);
		}
		expect(store.size()).toBe(MAX_PROVENANCE_ENTRIES);
		expect(store.invalidCount()).toBe(1);
		const entries = store.snapshot();
		if (entries[0] === undefined || entries.at(-1) === undefined) throw new Error('expected entries');
		expect(entries[0].location?.value).toBe('/content/0');
		expect(entries.at(-1)?.location?.value).toBe(`/content/${MAX_PROVENANCE_ENTRIES - 1}`);
	});

	test('remains total for hostile objects and never accepts DOM-like bodies', () => {
		const store = createProvenanceStore();
		const hostile = Object.defineProperty({ ...base }, 'selector', {
			get: () => { throw new Error('getter failed'); }
		});
		expect(() => store.record(hostile)).not.toThrow();
		const revocable = Proxy.revocable({ ...base }, {});
		revocable.revoke();
		expect(() => store.record(revocable.proxy)).not.toThrow();
		expect(store.record({ ...base, node: { nodeType: 1 } }).ok).toBe(false);
		expect(store.size()).toBe(0);
	});
});
