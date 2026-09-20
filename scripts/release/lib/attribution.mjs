// RFC-5304 Story A: machine-readable attribution parsing for docs/attribution.md.
// Offline, deterministic, ASCII-only. No DOM, no host globals beyond node builtins.

import fs from 'node:fs';

export const ATTRIBUTION_BLOCK_MARKER = 'defuddle-attribution';

/** Required fields and how to validate them. Stable contract - see docs/attribution.md. */
export const ATTRIBUTION_FIELDS = /** @type {const} */ ([
	{ key: 'upstream-repository', test: (v) => /^https:\/\/github\.com\/[\w.-/]+\.git$/.test(v) },
	{ key: 'upstream-version', test: (v) => /^\d+\.\d+\.\d+$/.test(v) },
	{ key: 'upstream-frozen-commit', test: (v) => /^[0-9a-f]{40}$/.test(v) },
	{ key: 'fork-repository', test: (v) => /^https:\/\/github\.com\/[\w.-/]+\.git$/.test(v) },
	{ key: 'license', test: (v) => v === 'MIT' },
	{ key: 'license-file', test: (v) => v === 'LICENSE' },
	{ key: 'fork-scope', test: (v) => v === 'successor-engine' }
]);

/**
 * Parse the `<!-- defuddle-attribution ... -->` block from attribution markdown.
 * @param {string} markdown
 * @returns {{ fields: Record<string, string>, errors: string[] }}
 */
export function parseAttribution(markdown) {
	const pattern = new RegExp(`<!--\\s*${ATTRIBUTION_BLOCK_MARKER}\\s*([\\s\\S]*?)-->`);
	const match = pattern.exec(markdown);
	if (!match) {
		return { fields: {}, errors: [`missing machine-readable block '${ATTRIBUTION_BLOCK_MARKER}'`] };
	}
	/** @type {Record<string, string>} */
	const fields = {};
	/** @type {string[]} */
	const errors = [];
	for (const rawLine of match[1].split('\n')) {
		const line = rawLine.trim();
		if (line === '') continue;
		const sep = line.indexOf(':');
		if (sep === -1) {
			errors.push(`unparseable attribution line: ${JSON.stringify(line)}`);
			continue;
		}
		const key = line.slice(0, sep).trim();
		const value = line.slice(sep + 1).trim();
		if (key in fields) errors.push(`duplicate attribution field: ${key}`);
		fields[key] = value;
	}
	return { fields, errors };
}

/**
 * @param {string} repoRoot
 * @returns {{ fields: Record<string, string>, errors: string[] }}
 */
export function readAttribution(repoRoot) {
	const path = `${repoRoot}/docs/attribution.md`;
	if (!fs.existsSync(path)) {
		return { fields: {}, errors: [`missing docs/attribution.md`] };
	}
	return parseAttribution(fs.readFileSync(path, 'utf8'));
}
