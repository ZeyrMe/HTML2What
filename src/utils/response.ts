/** Bound decoded response bytes, including chunked and compressed responses. */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/** Discard an unread response without replacing the original request error. */
export async function cancelResponse(response: Response): Promise<void> {
	try { await response.body?.cancel(); } catch { /* Already closed or errored. */ }
}

export async function readResponseBytes(response: Response): Promise<ArrayBuffer> {
	const declared = Number(response.headers.get('content-length'));
	if (declared > MAX_RESPONSE_BYTES) {
		await cancelResponse(response);
		throw new Error('Response too large (max 5MB)');
	}
	if (!response.body) return new ArrayBuffer(0);
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > MAX_RESPONSE_BYTES) throw new Error('Response too large (max 5MB)');
			chunks.push(value);
		}
		const result = new Uint8Array(size);
		let offset = 0;
		for (const chunk of chunks) {
			result.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return result.buffer;
	} catch (error) {
		try { await reader.cancel(); } catch { /* Preserve the read failure. */ }
		throw error;
	} finally {
		reader.releaseLock();
	}
}

export async function readResponseText(response: Response): Promise<string> {
	return new TextDecoder().decode(await readResponseBytes(response));
}

export async function readResponseJson(response: Response): Promise<unknown> {
	return JSON.parse(await readResponseText(response));
}
