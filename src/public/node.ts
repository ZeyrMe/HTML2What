/** RFC-5301 Node adapter: owns the optional linkedom parser dependency. */

import { readDocument } from './read';
import { createPublicApiFailure } from './errors';
import type { ReadOptions, ReadResult } from './contracts';

export async function read(input: unknown, options?: ReadOptions): Promise<ReadResult> {
	if (typeof input !== 'string') return readDocument(input, options);
	let doc: Document;
	try {
		doc = options?.parseHtml !== undefined
			? options.parseHtml(input, options.url)
			: (await import('../utils/linkedom-compat')).parseLinkedomHTML(input, options?.url);
	} catch {
		const payload = createPublicApiFailure('READ_FAILED', 'the input could not be read', [
			{ code: 'read-failed', path: '/input', message: 'the input could not be read' },
		]);
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
	return readDocument(doc, options);
}
