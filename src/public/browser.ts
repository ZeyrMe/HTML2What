/** RFC-5301 browser adapter: no Node parser or optional dependency imports. */

import { readDocument } from './read';
import type { ReadOptions, ReadResult } from './contracts';
import { createPublicApiFailure, createReadFailedFailure } from './errors';

export async function read(input: unknown, options?: ReadOptions): Promise<ReadResult> {
	if (typeof input !== 'string') return readDocument(input, options);
	if (options?.parseHtml === undefined) {
		const payload = createPublicApiFailure('READ_INPUT_INVALID', 'a browser parser is required for string input', [
			{ code: 'parse-html-required', path: '/options/parseHtml', message: 'pass a browser parser for string input' },
		]);
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
	let doc: Document;
	try {
		doc = options.parseHtml(input, options.url);
	} catch {
		const payload = createReadFailedFailure();
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
	return readDocument(doc, options);
}
