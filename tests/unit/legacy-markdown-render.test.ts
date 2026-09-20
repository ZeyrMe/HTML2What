import { describe, expect, test } from 'vitest';
import {
	formatLegacyLinkDestination,
	formatLegacyLinkTitle
} from '../../src/exporters/legacy-markdown/render/markdown-format';

describe('RFC-2302 Story B pure legacy markdown render helpers', () => {
	test('formats link destinations without DOM or URL context', () => {
		expect(formatLegacyLinkDestination('https://example.com/page(1)')).toBe(
			'https://example.com/page\\(1\\)'
		);
		expect(formatLegacyLinkDestination('myapp:open shared page')).toBe(
			'<myapp:open shared page>'
		);
	});

	test('formats optional link titles with stable escaping', () => {
		expect(formatLegacyLinkTitle('Shared "page"')).toBe(' "Shared \\"page\\""');
		expect(formatLegacyLinkTitle(null)).toBe('');
	});
});
