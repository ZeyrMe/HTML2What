import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { StageHost } from '../../src/stages/ports';

const portsPath = fileURLToPath(new URL('../../src/stages/ports.ts', import.meta.url));

// Compile-time lock: StageHost must expose a standardizeContent capability with
// the historical standardizeContent parameter semantics.
type HostStandardize = StageHost['standardizeContent'];
type MatchesLegacySignature = HostStandardize extends (
	element: Element,
	metadata: { readonly title: string },
	doc: Document,
	debug?: boolean,
	subProfile?: Record<string, number>
) => void
	? true
	: never;
const _signatureLock: MatchesLegacySignature = true;
void _signatureLock;

describe('five-stage boundary: normalize standardize capability', () => {
	test('src/stages/ports.ts does not import ../standardize directly', () => {
		const source = readFileSync(portsPath, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.\/standardize'/);
	});

	test('normalize stage routes standardizeContent through the StageHost capability', () => {
		const source = readFileSync(portsPath, 'utf8');
		expect(source).toContain('host.standardizeContent(');
	});
});
