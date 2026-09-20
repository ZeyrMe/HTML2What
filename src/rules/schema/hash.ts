/**
 * RFC-4301 Story C — deterministic SHA-256 hash primitive.
 *
 * A self-contained, pure, synchronous SHA-256 (FIPS 180-4) implementation
 * over `string` input (UTF-8 encoded internally). It exists so the canonical
 * serializer/hash boundary stays deterministic and portable across the
 * browser, Node, and Cloudflare Worker environments without importing
 * `node:crypto`, a dynamic `import()`, a host global (e.g. `crypto.subtle`,
 * which is also async), or any polyfill.
 *
 * Module constraints:
 * - Pure and DOM-free; no imports at all, no host globals, no network, no
 *   script execution.
 * - No `any`, no type-escape assertions, no metaprogramming.
 * - Total: `sha256Hex` never throws and always returns 64 lowercase hex
 *   characters.
 */

// ---------------------------------------------------------------------------
// UTF-8 encoding (pure, no TextEncoder host global)
// ---------------------------------------------------------------------------

/** UTF-8 encode a string into bytes. Total: lone surrogates become U+FFFD. */
function utf8Bytes(input: string): number[] {
	const bytes: number[] = [];
	for (let i = 0; i < input.length; i++) {
		const codePoint = input.codePointAt(i);
		if (codePoint === undefined) continue;
		// Skip the low surrogate of a pair (codePointAt already advanced).
		if (codePoint > 0xffff) i++;
		if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
			// Lone surrogate: deterministic replacement, never throws.
			emitCodePoint(bytes, 0xfffd);
			continue;
		}
		emitCodePoint(bytes, codePoint);
	}
	return bytes;
}

function emitCodePoint(bytes: number[], codePoint: number): void {
	if (codePoint < 0x80) {
		bytes.push(codePoint);
	} else if (codePoint < 0x800) {
		bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
	} else if (codePoint < 0x10000) {
		bytes.push(
			0xe0 | (codePoint >> 12),
			0x80 | ((codePoint >> 6) & 0x3f),
			0x80 | (codePoint & 0x3f)
		);
	} else {
		bytes.push(
			0xf0 | (codePoint >> 18),
			0x80 | ((codePoint >> 12) & 0x3f),
			0x80 | ((codePoint >> 6) & 0x3f),
			0x80 | (codePoint & 0x3f)
		);
	}
}

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4)
// ---------------------------------------------------------------------------

/** Round constants (first 32 bits of the fractional parts of cube roots). */
const K: readonly number[] = [
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
	0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
	0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
	0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
	0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
	0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
	0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
	0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
	0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(x: number, n: number): number {
	return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/**
 * Compute the SHA-256 digest of `input` (UTF-8) as 64 lowercase hex
 * characters. Pure, synchronous, and total: never throws.
 */
export function sha256Hex(input: string): string {
	try {
		return sha256HexUnchecked(input);
	} catch {
		// Unreachable for string inputs, but the hash boundary must be total.
		return '0'.repeat(64);
	}
}

function sha256HexUnchecked(input: string): string {
	const bytes = utf8Bytes(input);
	const bitLength = bytes.length * 8;

	// Padding: 0x80, zeros, then the 64-bit big-endian bit length.
	bytes.push(0x80);
	while (bytes.length % 64 !== 56) bytes.push(0);
	// Message lengths are JS-safe here (< 2^53 bits in any realistic input);
	// the high word is still computed correctly.
	const high = Math.floor(bitLength / 0x100000000);
	const low = bitLength >>> 0;
	bytes.push((high >>> 24) & 0xff, (high >>> 16) & 0xff, (high >>> 8) & 0xff, high & 0xff);
	bytes.push((low >>> 24) & 0xff, (low >>> 16) & 0xff, (low >>> 8) & 0xff, low & 0xff);

	let h0 = 0x6a09e667;
	let h1 = 0xbb67ae85;
	let h2 = 0x3c6ef372;
	let h3 = 0xa54ff53a;
	let h4 = 0x510e527f;
	let h5 = 0x9b05688c;
	let h6 = 0x1f83d9ab;
	let h7 = 0x5be0cd19;

	const w = new Array<number>(64);
	for (let block = 0; block < bytes.length; block += 64) {
		for (let t = 0; t < 16; t++) {
			const i = block + t * 4;
			const b0 = bytes[i];
			const b1 = bytes[i + 1];
			const b2 = bytes[i + 2];
			const b3 = bytes[i + 3];
			const nextW =
				((b0 !== undefined ? b0 : 0) << 24) |
				((b1 !== undefined ? b1 : 0) << 16) |
				((b2 !== undefined ? b2 : 0) << 8) |
				(b3 !== undefined ? b3 : 0);
			w[t] = nextW >>> 0;
		}
		for (let t = 16; t < 64; t++) {
			const wt15 = w[t - 15];
			const wt2 = w[t - 2];
			const s0 =
				(wt15 !== undefined ? rotr(wt15, 7) ^ rotr(wt15, 18) ^ (wt15 >>> 3) : 0) >>> 0;
			const s1 =
				(wt2 !== undefined ? rotr(wt2, 17) ^ rotr(wt2, 19) ^ (wt2 >>> 10) : 0) >>> 0;
			const wt16 = w[t - 16];
			const wt7 = w[t - 7];
			w[t] =
				((wt16 !== undefined ? wt16 : 0) +
					s0 +
					(wt7 !== undefined ? wt7 : 0) +
					s1) >>>
				0;
		}

		let a = h0;
		let b = h1;
		let c = h2;
		let d = h3;
		let e = h4;
		let f = h5;
		let g = h6;
		let h = h7;

		for (let t = 0; t < 64; t++) {
			const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const kt = K[t];
			const wt = w[t];
			const temp1 =
				(h + s1 + ch + (kt !== undefined ? kt : 0) + (wt !== undefined ? wt : 0)) >>> 0;
			const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (s0 + maj) >>> 0;
			h = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}

		h0 = (h0 + a) >>> 0;
		h1 = (h1 + b) >>> 0;
		h2 = (h2 + c) >>> 0;
		h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0;
		h5 = (h5 + f) >>> 0;
		h6 = (h6 + g) >>> 0;
		h7 = (h7 + h) >>> 0;
	}

	return [h0, h1, h2, h3, h4, h5, h6, h7]
		.map((word) => word.toString(16).padStart(8, '0'))
		.join('');
}
