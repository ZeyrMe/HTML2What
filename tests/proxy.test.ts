import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { getProxyUrl } from '../src/fetch';

beforeEach(() => {
	// Empty values are treated as unset by the production precedence chain.
	vi.stubEnv('HTTPS_PROXY', '');
	vi.stubEnv('https_proxy', '');
	vi.stubEnv('HTTP_PROXY', '');
	vi.stubEnv('http_proxy', '');
	vi.stubEnv('ALL_PROXY', '');
	vi.stubEnv('all_proxy', '');
	vi.stubEnv('NO_PROXY', '');
	vi.stubEnv('no_proxy', '');
});

afterEach(() => {
	vi.unstubAllEnvs();
});

describe('getProxyUrl — env-var precedence', () => {
	test('no proxy vars → no proxy URL', () => {
		expect(getProxyUrl('https://example.com')).toBeNull();
	});

	test('HTTPS_PROXY used for https URLs', () => {
		vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.com:8080');
		expect(getProxyUrl('https://example.com')?.href).toBe('http://proxy.example.com:8080/');
	});

	test('HTTP_PROXY used for http URLs', () => {
		vi.stubEnv('HTTP_PROXY', 'http://proxy.example.com:8080');
		expect(getProxyUrl('http://example.com')?.href).toBe('http://proxy.example.com:8080/');
	});

	test('ALL_PROXY used as fallback', () => {
		vi.stubEnv('ALL_PROXY', 'http://proxy.example.com:8080');
		expect(getProxyUrl('https://example.com')?.href).toBe('http://proxy.example.com:8080/');
	});

	test('HTTPS_PROXY takes precedence over ALL_PROXY for https', () => {
		vi.stubEnv('HTTPS_PROXY', 'http://specific.example.com:8080');
		vi.stubEnv('ALL_PROXY', 'http://fallback.example.com:8080');
		expect(getProxyUrl('https://example.com')?.href).toBe('http://specific.example.com:8080/');
	});

	test('HTTPS_PROXY not used for http URLs', () => {
		vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.com:8080');
		expect(getProxyUrl('http://example.com')).toBeNull();
	});
});

describe('getProxyUrl — NO_PROXY exclusions', () => {
	beforeEach(() => {
		vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.com:8080');
	});

	test('NO_PROXY wildcard * bypasses proxy', () => {
		vi.stubEnv('NO_PROXY', '*');
		expect(getProxyUrl('https://example.com')).toBeNull();
	});

	test('NO_PROXY exact hostname bypasses proxy', () => {
		vi.stubEnv('NO_PROXY', 'example.com');
		expect(getProxyUrl('https://example.com')).toBeNull();
	});

	test('NO_PROXY does not match unrelated hostname', () => {
		vi.stubEnv('NO_PROXY', 'other.com');
		expect(getProxyUrl('https://example.com')?.href).toBe('http://proxy.example.com:8080/');
	});

	test('NO_PROXY leading-dot matches subdomain', () => {
		vi.stubEnv('NO_PROXY', '.example.com');
		expect(getProxyUrl('https://sub.example.com')).toBeNull();
	});

	test('NO_PROXY leading-dot matches bare domain', () => {
		vi.stubEnv('NO_PROXY', '.example.com');
		expect(getProxyUrl('https://example.com')).toBeNull();
	});

	test('NO_PROXY leading-dot does not match unrelated domain', () => {
		vi.stubEnv('NO_PROXY', '.example.com');
		expect(getProxyUrl('https://notexample.com')?.href).toBe('http://proxy.example.com:8080/');
	});

	test('NO_PROXY comma-separated list', () => {
		vi.stubEnv('NO_PROXY', 'other.com, example.com, another.com');
		expect(getProxyUrl('https://example.com')).toBeNull();
	});

	test('malformed proxy URL returns null', () => {
		vi.stubEnv('HTTPS_PROXY', 'not-a-valid-url');
		expect(getProxyUrl('https://example.com')).toBeNull();
	});
});
