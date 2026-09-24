import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * RFC-6201 Story D contract: the CLI production path must not import the
 * legacy `Defuddle` facade (src/defuddle.ts) or consume `DefuddleResponse`.
 */
const cliSource = readFileSync(join(__dirname, '..', 'src', 'cli.ts'), 'utf8');
const frontmatterSource = readFileSync(join(__dirname, '..', 'src', 'frontmatter.ts'), 'utf8');

describe('CLI hard-fork contract', () => {
	test('cli.ts does not import the legacy defuddle facade', () => {
		expect(cliSource).not.toMatch(/from\s+['"][./]*defuddle['"]/);
		expect(cliSource).not.toMatch(/import\s*\{[^}]*\bDefuddle\b[^}]*\}/);
	});

	test('cli.ts does not reference DefuddleResponse', () => {
		expect(cliSource).not.toContain('DefuddleResponse');
	});

	test('frontmatter.ts does not import the legacy defuddle facade', () => {
		expect(frontmatterSource).not.toMatch(/from\s+['"][./]*defuddle['"]/);
	});

	test('frontmatter.ts does not reference DefuddleResponse', () => {
		expect(frontmatterSource).not.toContain('DefuddleResponse');
	});

	test('cli.ts routes through the public read/exportDocument APIs', () => {
		expect(cliSource).toMatch(/from\s+['"]\.\/public\/node['"]/);
		expect(cliSource).toMatch(/from\s+['"]\.\/public\/export-document['"]/);
	});
});
