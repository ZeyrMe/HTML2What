/** RFC-5301 Node adapter: owns the optional linkedom parser dependency. */

import { readDocument } from './read';
import { createReadFailedFailure } from './errors';
import type { ReadOptions, ReadResult } from './contracts';

export async function read(input: unknown, options?: ReadOptions): Promise<ReadResult> {
	if (typeof input !== 'string') return readDocument(input, options);
	let doc: Document;
	try {
		doc = options?.parseHtml !== undefined
			? options.parseHtml(input, options.url)
			: (await import('../utils/linkedom-compat')).parseLinkedomHTML(input, options?.url);
	} catch {
		const payload = createReadFailedFailure();
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
	return readDocument(doc, options);
}
