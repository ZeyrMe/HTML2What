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
	type HardForkErrorCode,
	type HardForkError,
	type HardForkExportFormat,
	type HardForkExportOptions,
	type HardForkExportResult,
	type HardForkReadOptions,
	type HardForkReadResult,
} from '../../src/node';
import {
	read as browserRead,
	type HardForkReadResult as BrowserReadResult,
} from '../../src/browser';

const options: HardForkReadOptions = { url: 'https://example.com' };
const reading: Promise<HardForkReadResult> = read('<article>Body</article>', options);
expectTypeOf(reading).toEqualTypeOf<Promise<HardForkReadResult>>();
expectTypeOf(browserRead('<article>Body</article>', options)).toEqualTypeOf<Promise<BrowserReadResult>>();

reading.then((result) => {
	if (result.status === 'success') {
		expectTypeOf(result.profile.schemaVersion).toMatchTypeOf<{
			readonly major: number;
			readonly minor: number;
		}>();
		expectTypeOf(result.profile.schemaVersion).not.toMatchTypeOf<string>();
	} else {
		const error: HardForkError = result.error;
		const code: HardForkErrorCode = error.code;
		expectTypeOf(code).toEqualTypeOf<HardForkErrorCode>();
	}
});

const format: HardForkExportFormat = 'gfm';
const request: HardForkExportOptions = { format };
const exported: HardForkExportResult = exportDocument({} as never, request);
expectTypeOf(exported).toEqualTypeOf<HardForkExportResult>();
if (exported.status === 'success' || exported.status === 'lossy') {
	const output: string = exported.output;
	expectTypeOf(output).toBeString();
} else {
	const code: HardForkErrorCode = exported.error.code;
	expectTypeOf(code).toEqualTypeOf<HardForkErrorCode>();
}
