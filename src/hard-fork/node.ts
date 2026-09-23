/**
 * RFC-6101 Story A — hard-fork Node adapter.
 *
 * Owns the optional linkedom dependency: string input is parsed with
 * linkedom unless the caller injects a `parseHtml` port. Document input is
 * handed to the DOM-free core read implementation unchanged.
 */

import { readDocument } from './read';
import { createHardForkError } from './errors';
import type {
	HardForkReadOptions,
	HardForkReadResult,
} from './contracts';

export async function read(
	input: unknown,
	options?: HardForkReadOptions,
): Promise<HardForkReadResult> {
	if (typeof input !== 'string') return readDocument(input, options);
	let doc: Document;
	try {
		doc = options?.parseHtml !== undefined
			? options.parseHtml(input, options.url)
			: (await import('../utils/linkedom-compat')).parseLinkedomHTML(input, options?.url);
	} catch {
		const error = createHardForkError('READ_FAILED', 'the input HTML could not be parsed', [
			{ code: 'parse-failed', path: '/input', message: 'the parser threw while parsing the input' },
		]);
		return Object.freeze({ status: 'failure' as const, error, issues: error.issues });
	}
	return readDocument(doc, options);
}
