/**
 * RFC-6201 Story C/D closeout: the application layer's structured input and
 * clone errors no longer carry pre-fork `Defuddle*` class names, `name`
 * values, or `[defuddle]` message prefixes.
 *
 * Fail-closed guarantees:
 * - the old class names are zero-reachable anywhere in production `src`;
 * - the application layer's error modules carry no bracketed `defuddle`
 *   branding;
 * - the replacement classes still carry the structured codes and neutral
 *   engine messages (behavior matrix for the extraction session entries).
 */

import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ReadInputError, WorkingDocumentCloneError } from '../../src/application/errors';
import { createExtractionRuntimeBase } from '../../src/application/runtime';
import { parseDocument } from '../helpers';

const SRC_ROOT = join(__dirname, '../../src');

function collectSourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			out.push(...collectSourceFiles(full));
		} else if (entry.endsWith('.ts')) {
			out.push(full);
		}
	}
	return out;
}

describe('RFC-6201 application error class rename', () => {
	test('pre-fork Defuddle error class names are zero-reachable in src', () => {
		for (const file of collectSourceFiles(SRC_ROOT)) {
			const source = readFileSync(file, 'utf8');
			expect(source, `${file} must not reference the pre-fork error class`).not.toMatch(
				/\bDefuddle(Input|Clone)Error\b/,
			);
		}
	});

	test('application errors carry no [defuddle] branding', () => {
		const errors = readFileSync(join(SRC_ROOT, 'application/errors.ts'), 'utf8');
		// Strip comments: only runtime identifiers/messages must be brand-free.
		const runtime = errors.replace(/\/\*[\s\S]*?\*\//g, '');
		expect(runtime).not.toContain('[defuddle]');
		expect(runtime).not.toContain('Defuddle');
	});

	test('ReadInputError keeps the structured code and neutral message', () => {
		const error = new ReadInputError({ code: 'invalid-url', message: 'not a URL' } as never);
		expect(error).toBeInstanceOf(Error);
		expect(error.name).toBe('ReadInputError');
		expect(error.code).toBe('invalid-url');
		expect(error.message).not.toMatch(/defuddle/i);
		expect(error.message).toContain('invalid-url');
	});

	test('WorkingDocumentCloneError keeps the structured code and neutral message', () => {
		const error = new WorkingDocumentCloneError({ code: 'undefined-window', message: 'no window' } as never);
		expect(error.name).toBe('WorkingDocumentCloneError');
		expect(error.code).toBe('undefined-window');
		expect(error.message).not.toMatch(/defuddle/i);
		expect(error.message).toContain('undefined-window');
	});

	test('the extraction runtime surfaces ReadInputError for invalid input', () => {
		expect(
			() => createExtractionRuntimeBase('not-a-document' as never, {}),
		).toThrow(ReadInputError);
	});

	test('the extraction runtime accepts a valid document', () => {
		const runtime = createExtractionRuntimeBase(
			parseDocument('<html><body><p>ok</p></body></html>', 'https://example.com/a'),
			{},
		);
		expect(runtime.context.source.url).toBe('https://example.com/a');
	});
});
