/**
 * RFC-5301 — narrowed catch semantics in the public `read` adapters.
 *
 * Known recoverable input/parse failures must come back as structured
 * `READ_FAILED` results; unknown programming/invariant errors from the
 * engine must keep propagating (no blanket catch).
 */
import { describe, expect, test } from 'vitest';
import { readDocument } from '../../src/public/read';
import { read as readNode } from '../../src/public/node';
import { read as readBrowser } from '../../src/public/browser';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

describe('narrowed catch in public read adapters', () => {
	test('parse failures stay structured (parser throws)', async () => {
		for (const read of [readNode, readBrowser]) {
			const result = await read('<article>Body</article>', {
				parseHtml: () => {
					throw new Error('secret parser detail');
				}
			});
			expect(result.status).toBe('failure');
			if (result.status !== 'failure') return;
			expect(result.error.code).toBe('READ_FAILED');
			expect(result.error.message).not.toContain('secret');
		}
	});

	test('engine invariant errors propagate out of readDocument', async () => {
		// A structurally Document-like value whose DOM methods throw an
		// invariant error: this is an engine-contract violation, not a known
		// recoverable parse failure, so it must throw (previously READ_FAILED).
		const boobyTrappedDoc = {
			nodeType: 9,
			querySelector: () => {
				throw new Error('invariant: document is not usable');
			},
			querySelectorAll: () => {
				throw new Error('invariant: document is not usable');
			}
		};
		const asUnknown: unknown = boobyTrappedDoc;
		const doc = asUnknown as Document;
		await expect(readDocument(doc)).rejects.toThrow('working-document-clone invalid-source');
	});

	test('valid documents still parse through the node adapter', async () => {
		const doc = parseLinkedomHTML('<article><h1>Title</h1><p>Body</p></article>');
		const result = await readNode(doc);
		expect(result.status).toBe('success');
	});
});
