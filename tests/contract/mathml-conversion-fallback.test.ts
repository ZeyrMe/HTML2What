import { describe, expect, test } from 'vitest';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { exportDocument } from '../../src/api/export';
import { parseDocument } from '../helpers';

describe('failed MathML conversion', () => {
	test.each(['inline', 'block'])('preserves %s MathML as literal source rather than TeX', display => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			`<div data-defuddle-math="recovered" data-defuddle-math-format="mathml" data-defuddle-math-display="${display}">&lt;math href="javascript:alert(1)"&gt;CLICKME&lt;/math&gt;</div>`);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(JSON.stringify(result.profile)).not.toContain('"kind":"math');
		const html = exportDocument(result.profile, { format: 'html' });
		expect(html).toMatchObject({ output: expect.stringContaining('&lt;math') });
		expect(html).toMatchObject({ output: expect.not.stringContaining('<math') });
		const markdown = exportDocument(result.profile, { format: 'obsidian' });
		expect(markdown).toMatchObject({ output: expect.stringContaining(display === 'block' ? '```' : '`<math') });
	});
});
