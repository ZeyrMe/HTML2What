import { expectTypeOf } from 'vitest';
import {
	exportDocument,
	read,
	type ExportDocumentOptions,
	type ExportDocumentResult,
	type PublicApiErrorCode,
	type ReadOptions,
	type ReadResult
} from '../../src/public';

const options: ReadOptions = { useAsync: false, url: 'https://example.com' };
const reading = read('<article>Body</article>', options);
expectTypeOf(reading).toEqualTypeOf<Promise<ReadResult>>();

reading.then((result) => {
	if (result.status === 'success') {
		expectTypeOf(result.profile).toMatchTypeOf<{ readonly schemaVersion: { readonly major: number; readonly minor: number } }>();
	} else {
		const code: PublicApiErrorCode = result.error.code;
		expectTypeOf(code).toEqualTypeOf<PublicApiErrorCode>();
	}
});

const request: ExportDocumentOptions = { format: 'gfm' };
const exported = exportDocument({} as never, request);
expectTypeOf(exported).toEqualTypeOf<ExportDocumentResult>();
if (exported.status === 'success' || exported.status === 'lossy') {
	const output: string = exported.output;
	expectTypeOf(output).toBeString();
} else {
	const code: PublicApiErrorCode = exported.error.code;
	expectTypeOf(code).toEqualTypeOf<PublicApiErrorCode>();
}
