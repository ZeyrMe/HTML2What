import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	createResourceRegistry,
	normalizeResourceUrl,
	serializeResourceRegistry,
	type ResourceInput
} from '../../src/profile/resources';

const baseUrl = 'https://example.com/articles/page';

describe('RFC-3102 Story B resource registry', () => {
	test('normalizes relative URLs and deterministically deduplicates resources', () => {
		const inputs: ResourceInput[] = [
			{ url: 'img/b.png', alt: 'B' },
			{ url: 'https://example.com/articles/img/a.png', alt: 'A' },
			{ url: './img/b.png', title: 'B title' },
			{ url: '/articles/img/a.png', alt: 'duplicate A', source: 'later' }
		];
		const result = createResourceRegistry(inputs, baseUrl);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		expect(result.value.resources).toEqual([
			{ id: 'r1', url: 'https://example.com/articles/img/a.png', alt: 'A', source: 'later' },
			{ id: 'r2', url: 'https://example.com/articles/img/b.png', alt: 'B', title: 'B title' }
		]);
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.resources)).toBe(true);
		for (const resource of result.value.resources) expect(Object.isFrozen(resource)).toBe(true);
	});

	test('keeps IDs and serialization stable when inputs are reordered', () => {
		const first = createResourceRegistry([{ url: 'z.png' }, { url: 'a.png' }], baseUrl);
		const second = createResourceRegistry([{ url: 'a.png' }, { url: 'z.png' }], baseUrl);
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value).toEqual(second.value);
		expect(serializeResourceRegistry(first.value)).toBe(serializeResourceRegistry(second.value));
	});

	test('rejects empty, invalid and unsafe URL schemes without network access', () => {
		for (const raw of ['', 'http://[bad', 'javascript:alert(1)', 'data:image/png;base64,AA', 'ftp://example.com/file']) {
			const result = normalizeResourceUrl(raw, baseUrl);
			expect(result.ok).toBe(false);
		}

		const result = createResourceRegistry([{ url: 'ok.png' }, { url: 'javascript:alert(1)' }], baseUrl);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.index).toBe(1);
			expect(result.error.code).toBe('unsupported-protocol');
		}
	});

	test('is DOM-free and has no fetch or download dependency', () => {
		const source = readFileSync('src/profile/resources.ts', 'utf8');
		expect(source).not.toMatch(/^\s*import\s/m);
		expect(source).not.toMatch(/from\s+['"][^'"]*dom[^'"]*['"]/i);
		expect(source).not.toMatch(/\bfetch\s*\(/);
	});
});
