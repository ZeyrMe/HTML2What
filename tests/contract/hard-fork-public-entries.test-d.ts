/**
 * RFC-6101 Story B — type-level consumption of the new public entries.
 *
 * Consumers must be able to use the exported hard-fork types from the
 * root/node and browser entries without any legacy response types.
 */

import { expectTypeOf } from 'vitest';
import {
	exportDocument,
	read,
	type ApiErrorCode,
	type ApiError,
	type ExportFormat,
	type ExportOptions,
	type ExportResult,
	type ReadOptions,
	type ReadResult,
} from '../../src/node';
import {
	read as browserRead,
	type ReadResult as BrowserReadResult,
} from '../../src/browser';

const options: ReadOptions = { url: 'https://example.com' };
const reading: Promise<ReadResult> = read('<article>Body</article>', options);
expectTypeOf(reading).toEqualTypeOf<Promise<ReadResult>>();
expectTypeOf(browserRead('<article>Body</article>', options)).toEqualTypeOf<Promise<BrowserReadResult>>();

reading.then((result) => {
	if (result.status === 'success') {
		expectTypeOf(result.profile.schemaVersion).toMatchTypeOf<{
			readonly major: number;
			readonly minor: number;
		}>();
		expectTypeOf(result.profile.schemaVersion).not.toMatchTypeOf<string>();
	} else {
		const error: ApiError = result.error;
		const code: ApiErrorCode = error.code;
		expectTypeOf(code).toEqualTypeOf<ApiErrorCode>();
	}
});

const format: ExportFormat = 'gfm';
const request: ExportOptions = { format };
const exported: ExportResult = exportDocument({} as never, request);
expectTypeOf(exported).toEqualTypeOf<ExportResult>();
if (exported.status === 'success' || exported.status === 'lossy') {
	const output: string = exported.output;
	expectTypeOf(output).toBeString();
} else {
	const code: ApiErrorCode = exported.error.code;
	expectTypeOf(code).toEqualTypeOf<ApiErrorCode>();
}
