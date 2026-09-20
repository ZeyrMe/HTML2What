import { describe, expect, test } from 'vitest';
import { createPackageManifest } from '../../src/rules/schema/package-validate';

const hash = `sha256-${'a'.repeat(64)}`;

function validManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: 'official.rules',
		version: '1.2.3',
		engineRange: '>=0.19.0 <1.0.0',
		files: ['rules/article.json', 'rules/github.json'],
		hash,
		...overrides,
	};
}

describe('RFC-4301 Story B RulePackage manifest', () => {
	test('constructs and freezes a valid manifest with a parsed engine range', () => {
		const result = createPackageManifest(validManifest());

		expect(result).toEqual({
			ok: true,
			value: {
				id: 'official.rules',
				version: '1.2.3',
				engineRange: {
					comparators: [
						{ op: '>=', version: '0.19.0' },
						{ op: '<', version: '1.0.0' },
					],
				},
				files: ['rules/article.json', 'rules/github.json'],
				hash,
			},
		});
		if (!result.ok) return;
		expect(Object.keys(result.value)).toEqual(['id', 'version', 'engineRange', 'files', 'hash']);
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.engineRange)).toBe(true);
		expect(Object.isFrozen(result.value.engineRange.comparators)).toBe(true);
		expect(Object.isFrozen(result.value.engineRange.comparators[0])).toBe(true);
		expect(Object.isFrozen(result.value.files)).toBe(true);
	});

	test('rejects path traversal, absolute paths, URLs, non-JSON files, and duplicates', () => {
		const invalidFiles = [
			'../rules/article.json',
			'./rules/article.json',
			'/rules/article.json',
			'C:/rules/article.json',
			'\\\\server\\share\\article.json',
			'rules\\article.json',
			'https://example.test/rules.json',
			'rules/article.txt',
			'rules//article.json',
			'rules/../article.json',
			'rules/article.json ',
		];
		for (const file of invalidFiles) {
			const result = createPackageManifest(validManifest({ files: [file] }));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason).toBe('invalid-file-path');
		}

		const duplicate = createPackageManifest(validManifest({ files: ['rules/article.json', 'rules/article.json'] }));
		expect(duplicate.ok).toBe(false);
		if (!duplicate.ok) expect(duplicate.error.reason).toBe('duplicate-file');
	});

	test('accepts explicit comparator ranges and rejects non-canonical ranges', () => {
		for (const engineRange of ['=1.2.3', '^1.2.3', '~1.2.3', '>1.2.3', '>=1.2.3', '<1.2.3', '<=1.2.3']) {
			const result = createPackageManifest(validManifest({ engineRange }));
			expect(result.ok).toBe(true);
		}
		for (const engineRange of [
			'1.2.3',
			'v1.2.3',
			'>=1.2',
			'>=01.2.3',
			'>=1.2.3 || <2.0.0',
			'>=1.2.3 - 2.0.0',
			'>=1.2.3  <2.0.0',
			' >=1.2.3',
			'>=1.2.3\t<2.0.0',
		]) {
			const result = createPackageManifest(validManifest({ engineRange }));
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason).toBe('invalid-engine-range');
		}
	});

	test('rejects invalid versions, hashes, required fields, and executable extras', () => {
		for (const version of ['1.2', '01.2.3', 'v1.2.3', '1.2.3+build.1', '1.2.3-']) {
			expect(createPackageManifest(validManifest({ version })).ok).toBe(false);
		}
		for (const value of ['sha256-', `sha256-${'A'.repeat(64)}`, `sha1-${'a'.repeat(64)}`, `sha256-${'a'.repeat(63)}`]) {
			expect(createPackageManifest(validManifest({ hash: value })).ok).toBe(false);
		}
		for (const input of [
			validManifest({ handlerUrl: 'https://example.test/handler.js' }),
			validManifest({ dynamicImport: './handler.js' }),
			validManifest({ script: () => undefined }),
			validManifest({ files: [] }),
			validManifest({ files: [{ path: 'rules/article.json' }] }),
		]) {
			const result = createPackageManifest(input);
			expect(result.ok).toBe(false);
		}
	});

	test('rejects unknown nested fields and stays total for hostile proxies', () => {
		const unknownNested = createPackageManifest(validManifest({ engineRange: { comparators: [] } }));
		expect(unknownNested.ok).toBe(false);

		const hostileKeys = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		const hostileGet = new Proxy(validManifest(), { get: () => { throw new Error('hostile getter'); } });
		expect(() => createPackageManifest(hostileKeys)).not.toThrow();
		expect(() => createPackageManifest(hostileGet)).not.toThrow();
		expect(createPackageManifest(hostileKeys).ok).toBe(false);
		expect(createPackageManifest(hostileGet).ok).toBe(false);
	});
});
