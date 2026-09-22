/** RFC-5301 browser adapter: no Node parser or optional dependency imports. */

import { readDocument } from './read';
import type { ReadOptions, ReadResult } from './contracts';
import { createPublicApiFailure } from './errors';

export async function read(input: unknown, options?: ReadOptions): Promise<ReadResult> {
	if (typeof input !== 'string') return readDocument(input, options);
	if (options?.parseHtml === undefined) {
		const payload = createPublicApiFailure('READ_INPUT_INVALID', 'a browser parser is required for string input', [
			{ code: 'parse-html-required', path: '/options/parseHtml', message: 'pass a browser parser for string input' },
		]);
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
	try {
		return readDocument(options.parseHtml(input, options.url), options);
	} catch {
		const payload = createPublicApiFailure('READ_FAILED', 'the input could not be read', [
			{ code: 'read-failed', path: '/input', message: 'the input could not be read' },
		]);
		return Object.freeze({ status: 'failure' as const, ...payload });
	}
}
