/**
 * resolve/load hooks backing scripts/ts-extension-resolve.mjs.
 * Appends `.ts` when a relative specifier resolves to a TypeScript file
 * and no other resolution succeeds.
 */

import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
	try {
		return await nextResolve(specifier, context);
	} catch (error) {
		if (
			specifier.startsWith('.') &&
			!specifier.endsWith('.ts') &&
			!specifier.endsWith('.js')
		) {
			const baseDir = context.parentURL !== undefined
				? new URL('.', context.parentURL)
				: new URL('.', pathToFileURL(process.cwd() + '/'));
			const candidate = new URL(`${specifier}.ts`, baseDir);
			if (existsSync(fileURLToPath(candidate))) {
				return { url: candidate.href, shortCircuit: true };
			}
		}
		throw error;
	}
}
