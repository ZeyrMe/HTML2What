#!/usr/bin/env node
/**
 * RFC-6201 Story D / RFC-7101: the CLI production path uses the canonical
 * public API (`src/api`: `read` + `exportDocument`) and the canonical Document Profile. It never
 * imports the legacy facade (deleted with `src/defuddle.ts`, RFC-6201
 * Story D batch 3) or the legacy response type,
 * and never mutates a response object.
 */

import { Command } from 'commander';
import { writeFile, readFile } from 'fs/promises';
import { resolve } from 'path';
import { read } from './api/node';
import { exportDocument } from './api/export';
import type { ExportFormat } from './exporters/contracts';
import type { ReadOptions, ReadResult, ReadSuccess } from './api/contracts';
import type { ValidatedDocumentProfile } from './profile/validation/validated-profile';
import type { DocumentProfile, MetadataClaimKey } from './profile/document';
import type { ProfileNode } from './profile/nodes';
import { buildFrontmatter, pickMetadataClaim } from './frontmatter';
import { getInitialUA, fetchPage, extractRawMarkdown, cleanMarkdownContent, BOT_UA } from './fetch';

export interface ParseOptions {
	rules?: string;
	output?: string;
	markdown?: boolean;
	md?: boolean;
	json?: boolean;
	debug?: boolean;
	property?: string;
	lang?: string;
	userAgent?: string;
	frontmatter?: boolean;
}

interface ParseResult {
	output: string;
}

// ANSI color helpers (avoids chalk dependency which is ESM-only)
const useColor = process.stdout.isTTY ?? false;
const ansi = {
	red: (s: string) => useColor ? `\x1b[31m${s}\x1b[39m` : s,
	green: (s: string) => useColor ? `\x1b[32m${s}\x1b[39m` : s,
};

// Read version from package.json
const version = require('../package.json').version;

export async function readStdin(input: NodeJS.ReadStream = process.stdin): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: string[] = [];
		const cleanup = () => {
			input.off('data', onData);
			input.off('end', onEnd);
			input.off('error', onError);
			input.off('close', onClose);
		};
		const onData = (chunk: string) => { chunks.push(chunk); };
		const onEnd = () => { cleanup(); resolve(chunks.join('')); };
		const onError = (error: Error) => { cleanup(); reject(error); };
		const onClose = () => { cleanup(); reject(new Error('Input closed before reaching end of stream')); };
		input.setEncoding('utf8');
		input.on('data', onData);
		input.once('end', onEnd);
		input.once('error', onError);
		input.once('close', onClose);
	});
}

/** True when the profile content tree carries no non-whitespace text. */
function profileHasText(node: ProfileNode): boolean {
	if (node.kind === 'text') return node.value.trim() !== '';
	const children: readonly ProfileNode[] = 'children' in node ? node.children : [];
	for (const child of children) {
		if (profileHasText(child)) return true;
	}
	return false;
}

function isUsableRead(result: ReadResult): result is ReadSuccess {
	return result.status === 'success' && profileHasText(result.profile.content);
}

/**
 * Run the hard-fork `read` boundary over one HTML payload. Returns the
 * discriminated `ReadResult`; the caller decides whether a failure or an
 * empty profile is terminal (the bot-UA retry may still produce a usable
 * profile).
 */
async function readProfile(
	html: string,
	url: string | undefined,
	wantDiagnostics: boolean,
	rules?: ReadOptions['rules'],
): Promise<ReadResult> {
	// The hard-fork source contract requires an absolute source identity. CLI
	// stdin/local-file inputs have no page URL, so use a stable host-owned
	// sentinel without changing page-relative URLs into a caller-visible API.
	return read(html, {
		url: url ?? 'https://cli.invalid/',
		diagnostics: wantDiagnostics,
		rules,
	});
}

/** Export the validated profile through the public `exportDocument` API. */
function exportProfile(profile: ValidatedDocumentProfile, format: ExportFormat): string {
	const outcome = exportDocument(profile, { format });
	if (outcome.status === 'failure') {
		throw new Error(`Export failed (${outcome.error.code}): ${outcome.error.message}`);
	}
	return outcome.output;
}

/** Closed sets accepted by --property. */
const METADATA_CLAIM_KEYS: readonly MetadataClaimKey[] = [
	'title',
	'description',
	'author',
	'published',
	'language',
	'site',
	'image',
];
const PROFILE_TOP_LEVEL_PROPERTIES: readonly (keyof DocumentProfile)[] = [
	'schemaVersion',
	'metadata',
	'content',
	'resources',
	'diagnostics',
	'provenance',
	'footnotes',
];

/** Read one property from the canonical profile: claim value or JSON shape. */
function readProfileProperty(profile: ValidatedDocumentProfile, property: string): string {
	if ((METADATA_CLAIM_KEYS as readonly string[]).includes(property)) {
		const key = property as MetadataClaimKey;
		return pickMetadataClaim(profile.metadata.claims, key)?.value ?? '';
	}
	if ((PROFILE_TOP_LEVEL_PROPERTIES as readonly string[]).includes(property)) {
		const key = property as keyof DocumentProfile;
		const value = profile[key];
		return value === undefined ? '' : JSON.stringify(value, null, 2);
	}
	throw new Error(
		`Unknown property "${property}". Allowed: canonical metadata claims (${METADATA_CLAIM_KEYS.join(', ')}) ` +
		`or top-level profile properties (${PROFILE_TOP_LEVEL_PROPERTIES.join(', ')}).`,
	);
}

export async function parseSource(source: string | undefined, options: ParseOptions, input: NodeJS.ReadStream = process.stdin): Promise<ParseResult> {
	// Handle --md alias
	if (options.md) {
		options.markdown = true;
	}

	const wantDiagnostics = options.json === true || options.debug === true;
	const ruleInput: unknown = options.rules ? JSON.parse(await readFile(resolve(options.rules), 'utf8')) : undefined;
	// The public read boundary validates this decoded, untrusted host data.
	const rules = ruleInput as ReadOptions['rules'];

	let html: string;
	let url: string | undefined;

	const usesStdin = !source || source === '-';
	const isUrl = !usesStdin && (source.startsWith('http://') || source.startsWith('https://'));

	if (usesStdin) {
		if (input.isTTY) {
			throw new Error('No input source provided. Pass a file path or URL, or pipe HTML to stdin.');
		}
		html = await readStdin(input);
	} else if (isUrl) {
		url = source;
		const initialUA = options.userAgent || getInitialUA(source);
		html = await fetchPage(source, initialUA, options.lang);
	} else {
		const filePath = resolve(process.cwd(), source);
		html = await readFile(filePath, 'utf-8');
	}

	const sourceLabel = usesStdin ? 'stdin' : source;

	let readResult = await readProfile(html, url, wantDiagnostics, rules);
	// Raw markdown recovered from a bot-UA retry (Obsidian Publish-style
	// sources): preserved verbatim as the exported markdown body.
	let rawMarkdown: string | undefined;

	// If no usable content was extracted from a URL, retry with bot UA.
	// Some sites (e.g. Obsidian Publish) serve pre-rendered content to bots.
	// The retry re-runs the full read/profile path; the original result is
	// never mutated. Skipped when the user set a UA explicitly.
	if (isUrl && !isUsableRead(readResult) && !options.userAgent) {
		try {
			const botHtml = await fetchPage(source, BOT_UA, options.lang);
			// Check for raw markdown before DOM parsing destroys whitespace
			const raw = extractRawMarkdown(botHtml);
			// Rule-bearing reads must export their filtered Profile, including on retries.
			if (raw && !rules?.length) rawMarkdown = cleanMarkdownContent(raw);
			const botRead = await readProfile(botHtml, url, wantDiagnostics, rules);
			if (isUsableRead(botRead)) {
				readResult = botRead;
			}
		} catch {
			// Bot UA may be blocked — keep the original result
		}
	}

	if (readResult.status === 'failure') {
		throw new Error(
			`Failed to extract content from ${sourceLabel} (${readResult.error.code}): ${readResult.error.message}`
		);
	}
	if (!isUsableRead(readResult)) {
		throw new Error(`No content could be extracted from ${sourceLabel}`);
	}
	const { profile, diagnostics } = readResult;

	// Format output
	let output: string;

	if (options.property) {
		output = readProfileProperty(profile, options.property);
	} else if (options.json) {
		output = JSON.stringify({ profile, diagnostics }, null, 2);
	} else if (options.markdown) {
		const body = rawMarkdown ?? exportProfile(profile, 'commonmark');
		output = options.frontmatter ? buildFrontmatter(profile, url) + body : body;
	} else {
		const body = exportProfile(profile, 'html');
		output = options.frontmatter ? buildFrontmatter(profile, url) + body : body;
	}

	return { output };
}

export function createProgram(): Command {
	const program = new Command();

	program
		.name('html2what')
		.description('Extract article content from web pages')
		.version(version);

	program
		.command('parse')
		.description('Parse HTML content from a file, URL, or stdin')
		.argument('[source]', 'HTML file path, URL, or "-" to read from stdin')
		.option('-o, --output <file>', 'Output file path (default: stdout)')
		.option('-m, --markdown', 'Convert content to markdown (commonmark exporter)')
		.option('--md', 'Alias for --markdown')
		.option('-j, --json', 'Output the canonical profile and diagnostics as JSON')
		.option('-f, --frontmatter', 'Prepend YAML frontmatter (canonical metadata claims) to the output')
		.option('-p, --property <name>', 'Extract a canonical metadata claim (e.g. title, author, site) or top-level profile property')
		.option('--rules <file>', 'Load an ordered JSON array of declarative site rules')
		.option('--debug', 'Enable debug mode (collect pipeline diagnostics)')
		.option('-l, --lang <code>', 'Preferred language for HTTP requests (BCP 47, e.g. en, fr, ja)')
		.option('-u, --user-agent <string>', 'Custom User-Agent header for HTTP requests (helps with 403/FORBIDDEN responses)')
		.action(async (source: string | undefined, options: ParseOptions) => {
			try {
				const { output } = await parseSource(source, options);

				// Handle output
				if (options.output) {
					const outputPath = resolve(process.cwd(), options.output);
					await writeFile(outputPath, output, 'utf-8');
					console.log(ansi.green(`Output written to ${options.output}`));
				} else {
					console.log(output);
				}
			} catch (error) {
				console.error(ansi.red('Error:'), error instanceof Error ? error.message : 'Unknown error occurred');
				process.exitCode = 1;
			}
		});

	return program;
}

const program = createProgram();

if (require.main === module) {
	program.parse();
}
