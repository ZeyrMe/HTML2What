import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';

const srcRoot = join(__dirname, '../../src');

// RFC-6201 Story C/D: runtime log strings must not carry the upstream brand.
// Scans the modules that own console output on the extraction path; comments
// and identifiers are out of scope here.
const LOG_OWNERS = [
	'utils.ts',
	'application/extraction-session.ts',
	'stages/find/schema-org-data.ts',
	'core/input/prepare/mobile-styles.ts'
] as const;

describe('RFC-6201 Story C/D — neutral runtime log prefix contract', () => {
	test('fail-closed: no upstream-brand runtime log strings in log-owning modules', () => {
		for (const rel of LOG_OWNERS) {
			const source = readFileSync(join(srcRoot, rel), 'utf8');
			const consoleCalls = source.match(/console\.(log|warn|error)\([^\n]*/g) ?? [];
			for (const call of consoleCalls) {
				expect(call, `${rel}: ${call}`).not.toContain('Defuddle');
			}
		}
	});

	test('the shared debug helper uses the neutral prefix', () => {
		expect(readFileSync(join(srcRoot, 'utils.ts'), 'utf8')).toContain(
			"console.log('html2md:', message, ...args)"
		);
	});
});
