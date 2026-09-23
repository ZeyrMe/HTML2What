/**
 * RFC-6101 Story B — legacy test-only convenience wrapper.
 *
 * The old `Defuddle(input, url, options)` wrapper function was removed
 * from the public Node entry. Tests that exercise the internal algorithm
 * still use the function form, so the exact wrapper semantics (string
 * input parsing, markdown/separateMarkdown response translation) are
 * preserved here for the test suite until Story C/D retire them.
 */

import { Defuddle as DefuddleClass } from '../../src/defuddle';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';
import type { DefuddleOptions, DefuddleResponse } from '../../src/types';

export async function Defuddle(
	input: Document | string | { window: { document: Document; location: { href: string } } },
	url?: string,
	options?: DefuddleOptions
): Promise<DefuddleResponse> {
	let doc: Document;
	// Truthy string only; an empty URL means "unspecified" for the context.
	let explicitUrl = typeof url === 'string' && url !== '' ? url : undefined;

	if (typeof input === 'string') {
		doc = parseLinkedomHTML(input, url);
	} else if (typeof input === 'object' && input !== null && 'window' in input && input.window?.document) {
		doc = input.window.document;
		const locationHref = input.window.location?.href;
		if (explicitUrl === undefined && typeof locationHref === 'string' && locationHref !== '') {
			explicitUrl = locationHref;
		}
	} else {
		doc = input as Document;
	}

	const defuddle = new DefuddleClass(doc, { ...options, url: explicitUrl });
	const result = await defuddle.parseAsync();

	const effectiveOptions = options ?? {};
	if (effectiveOptions.markdown || effectiveOptions.separateMarkdown) {
		// RFC-6101 Story C: the legacy flavor/bridge is deleted; the test
		// helper renders markdown through the hard-fork exporter registry
		// (commonmark, the CLI target) from the validated Profile.
		const built = buildValidatedContentProfile(doc, result.content, {
			title: result.title,
			description: result.description,
			author: result.author,
			published: result.published,
			site: result.site
		});
		let markdown = '';
		if (built.status === 'success') {
			const outcome = runRegisteredExporter(
				BUILT_IN_EXPORTER_REGISTRY,
				built.profile,
				'commonmark'
			);
			if (outcome.status !== 'failure') markdown = outcome.output;
		}
		if (effectiveOptions.markdown) {
			result.content = markdown;
		} else {
			result.contentMarkdown = markdown;
		}
	}

	return result;
}
