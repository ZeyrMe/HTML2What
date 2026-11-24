/** Node supplies the optional parser; all validation and extraction is shared. */
import { readDocument } from './read';
import type { ReadOptions, ReadResult } from './contracts';

export function read(input: unknown, options?: ReadOptions): Promise<ReadResult> {
	return readDocument(input, options, async () => {
		const { parseLinkedomHTML } = await import('../utils/linkedom-compat');
		return parseLinkedomHTML;
	});
}
