import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { PipelineAttemptInput, StageHost } from '../../src/stages/canonical-input';
import { normalizeExtractorOutput } from '../../src/stages/normalize/extractor-output';
import { normalizeContent } from '../../src/stages/normalize/stage';
import { parseDocument } from '../helpers';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const pipelinePath = `${repoRoot}/src/stages/normalize/stage.ts`;
const extractorOutputPath = `${repoRoot}/src/stages/normalize/extractor-output.ts`;
const sessionPath = `${repoRoot}/src/application/extraction-session.ts`;
const legacyStandardizePath = `${repoRoot}/src/standardize.ts`;
const locateContentPath = `${repoRoot}/src/stages/find/locate-content.ts`;
const stagePath = `${repoRoot}/src/stages/normalize/stage.ts`;

// Compile-time lock: the remaining StageHost capabilities stay in place
// after the normalizeContent forwarding capability was retired (ports now
// call the normalize-stage pipeline function directly) and the log
// capability moved to the explicit PipelineAttemptInput log port
// (RFC-6201 Story C stage host teardown).
type _HostCapabilities = Pick<
	StageHost,
	'debug'
>;
const _hostCapabilities: _HostCapabilities | undefined = undefined;
void _hostCapabilities;

// Compile-time lock: PipelineAttemptInput exposes the explicit log port.
type _AttemptInputHasLog = PipelineAttemptInput['log'];
const _attemptInputHasLog: _AttemptInputHasLog | undefined = undefined;
void _attemptInputHasLog;

describe('RFC-6201 Story D — normalize pipeline orchestration boundary', () => {
	test('fail-closed: the legacy src/standardize.ts orchestration shell no longer exists', () => {
		expect(existsSync(legacyStandardizePath)).toBe(false);
	});

	test('fail-closed: no production source references the deleted standardize module', () => {
		// Scan every production source file for any module specifier or path
		// that would resurrect the deleted shell.
		const scan = (dir: string): string[] => {
			const out: string[] = [];
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = `${dir}/${entry.name}`;
				if (entry.isDirectory()) out.push(...scan(full));
				else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
					const text = readFileSync(full, 'utf8');
					if (/from\s+'(\.\.?\/)+standardize'/.test(text)) {
						out.push(full);
					}
				}
			}
			return out;
		};
		expect(scan(`${repoRoot}/src`)).toEqual([]);
	});

	test('ownership: normalize/stage and extractor-output own separate entry points', () => {
		expect(typeof normalizeContent).toBe('function');
		expect(typeof normalizeExtractorOutput).toBe('function');
		const source = readFileSync(pipelinePath, 'utf8');
		const extractorSource = readFileSync(extractorOutputPath, 'utf8');
		expect(source).toContain('export function normalizeContent');
		expect(source).not.toContain('export function normalizeExtractorOutput');
		expect(extractorSource).toContain('export function normalizeExtractorOutput');
		// No compatibility alias for the old names.
		expect(source).not.toMatch(/standardizeContent/);
		expect(source).not.toMatch(/standardizeExtractorOutput/);
		expect(extractorSource).not.toMatch(/standardizeExtractorOutput/);
	});

	test('fail-closed: the pipeline depends only inward (normalize siblings + utils)', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(match => match[1]);
		expect(specifiers.length).toBeGreaterThan(0);
		for (const specifier of specifiers as string[]) {
			expect(
				specifier.startsWith('./') ||
				specifier === '../canonical-input' ||
				specifier === '../../profile/resources' ||
				specifier === '../../utils',
				`outward import ${specifier}`
			).toBe(true);
		}
	});

	test('fail-closed: the ports module is deleted and StageHost no longer exposes a normalizeContent capability', () => {
		expect(existsSync(portsPath)).toBe(false);
		const contractsSource = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contractsSource).not.toMatch(/^\tnormalizeContent\(/m);
		expect(contractsSource).not.toContain('host.normalizeContent');
	});

	test('fail-closed: StageHost no longer exposes a _log capability (log moved to the attempt input port)', () => {
		const contractsSource = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contractsSource).not.toContain('_log(');
		expect(contractsSource).not.toContain('host._log');
	});

	test('ownership: PipelineAttemptInput declares the explicit log port; ports log through input.log', () => {
		const contractsSource = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contractsSource).toContain('readonly log: (...args: unknown[]) => void;');
		// RFC-6201 Store C third narrow batch: the find adapter (and its log
		// forwarding) moved out of ports into the canonical find stage; the
		// locate sequence log calls live in the find-stage module, still
		// routed through the injected pipeline log port.
		expect(contractsSource).not.toContain('log: (...args) => input.log(...args)');
		const findStageSource = readFileSync(`${repoRoot}/src/stages/find/canonical-stage.ts`, 'utf8');
		expect(findStageSource).toContain('log: (...args) => pipeline.log(...args)');
		// RFC-6201 Story C increment: the locate sequence (with its historical
		// log calls) moved verbatim into the find-stage module; the log calls
		// now live there, still routed through the injected attempt log port.
		const locateContentSource = readFileSync(locateContentPath, 'utf8');
		expect(locateContentSource).toContain("input.log('Using contentSelector:'");
		expect(locateContentSource).toContain("input.log('Found content element via schema.org text')");
	});

	test('fail-closed: the canonical normalize stage wires the pipeline helper with unchanged parameter wiring', () => {
		expect(existsSync(portsPath)).toBe(false);
		const canonicalStagePath = `${repoRoot}/src/stages/normalize/canonical-stage.ts`;
		const canonicalStageSource = readFileSync(canonicalStagePath, 'utf8');
		const executionPath = `${repoRoot}/src/application/canonical-stage-execution.ts`;
		const executionSource = readFileSync(executionPath, 'utf8');
		const stageSource = readFileSync(stagePath, 'utf8');
		// RFC-6201 Store C closing batch: the ports module is deleted; the
		// canonical normalize stage module wires the helper.
		// The canonical normalize stage module wires the helper...
		expect(canonicalStageSource).toMatch(/import\s*\{\s*runNormalizePipeline/);
		expect(canonicalStageSource).toContain('runNormalizePipeline(contentElement');
		expect(canonicalStageSource).toContain('createNormalizedContent(payload, previous)');
		// ...and the production execution helper resolves the historical host
		// values: live source doc, working doc, debug, effective URL, context
		// source URL, and the doProfile-gated sub-profile.
		expect(executionSource).toContain('sourceDoc: host.sourceDoc');
		expect(executionSource).toContain('doc: host.doc');
		expect(executionSource).toContain('debug: host.debug');
		expect(executionSource).toContain('effectiveUrl: host.options.url || host.doc.URL');
		expect(executionSource).toContain('sourceUrl: host.context.source.url');
		expect(executionSource).toContain('subProfile: input.doProfile ? input.profile : undefined');
		expect(executionSource).not.toContain('normalizeContent(');
		expect(executionSource).not.toContain('host.standardizeContent');
		expect(executionSource).not.toContain("profileStep('standardizeContent'");
		expect(executionSource).not.toMatch(/from\s+'\.\.\/standardize'/);
		// The stage owns the content sequence directly: live source-doc argument,
		// debug flag, and sub-profile accumulator.
		expect(stageSource).toContain('export function normalizeContent');
		expect(stageSource).toContain("input.profileStep('normalizeContent'");
		expect(stageSource).toContain('input.host.sourceDoc');
		expect(stageSource).toContain('input.host.debug');
		expect(stageSource).toContain('input.subProfile');
		expect(stageSource).not.toMatch(/from\s+'\.\.\/standardize'/);
	});

	test('fail-closed: the extraction session no longer defines a normalizeContent forwarding method', () => {
		const source = readFileSync(sessionPath, 'utf8');
		expect(source).not.toMatch(/\tnormalizeContent\(/);
		expect(source).not.toMatch(/normalizeContent\(element, metadata/);
	});

	test('behavior: normalizeContent runs the steps in the locked order (non-debug)', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		const expected = [
			'standardizeDropCaps',
			'normalizeSpaces',
			'removeHtmlComments',
			'standardizeHeadings',
			'normalizeElements',
			'resolveSvgColors',
			'replaceCustomElements',
			'convertDataAsSpans',
			'convertBlockSpans',
			'unwrapLayoutTables',
			'flattenWrapperElements[1]',
			'removePermalinkAnchors',
			'stripUnwantedAttributes',
			'unwrapBareSpans',
			'unwrapSpecialLinks',
			'removeObsoleteElements',
			'removeEmptyElements',
			'removeTrailingHeadings',
			'removeOrphanedDividers[1]',
			'flattenWrapperElements[2]',
			'removeOrphanedDividers[2]',
			'stripExtraBrElements',
			'removeEmptyLines'
		];
		const positions = expected.map(name => source.indexOf(`step('${name}'`));
		for (const [index, position] of positions.entries()) {
			expect(position, `missing step ${expected[index]}`).toBeGreaterThanOrEqual(0);
			if (index > 0) {
				expect(position, `${expected[index]} must come after ${expected[index - 1]}`).toBeGreaterThan(positions[index - 1]!);
			}
		}
	});

	test('behavior: normalizeContent normalizes markup and honors debug mode', () => {
		const document = parseDocument(
			'<body><div id="x"><p><!-- c -->a<object></object></p><h2>End</h2></div></body>'
		);
		const root = document.getElementById('x')!;
		normalizeContent(root, { title: 'T' }, document);
		expect(root.querySelector('object')).toBeNull();
		expect(root.querySelector('h2')).toBeNull();

		const debugDoc = parseDocument(
			'<body><div id="y"><p>b</p><object></object></div></body>'
		);
		const debugRoot = debugDoc.getElementById('y')!;
		normalizeContent(debugRoot, { title: 'T' }, debugDoc, true);
		// Debug mode keeps the destructive passes (obsolete-element removal,
		// div flattening) off so the structure stays inspectable.
		expect(debugRoot.querySelector('object')).not.toBeNull();
	});

	test('behavior: normalizeContent wires subProfile into its internal step names', () => {
		const document = parseDocument(
			'<body><div id="x"><p>a</p><object></object></div></body>'
		);
		const root = document.getElementById('x')!;
		const subProfile: Record<string, number> = {};
		normalizeContent(root, { title: 'T' }, document, false, subProfile);
		expect(Object.keys(subProfile).length).toBeGreaterThan(0);
		expect(Object.keys(subProfile)).toContain('standardizeDropCaps');
		expect(Object.keys(subProfile)).toContain('removeObsoleteElements');
		for (const duration of Object.values(subProfile)) {
			expect(duration).toBeGreaterThanOrEqual(0);
		}
	});

	test('behavior: normalize stage keeps profileStep names and order (normalizeContent before resolveRelativeUrls)', () => {
		const source = readFileSync(stagePath, 'utf8');
		const normalizeIdx = source.indexOf("input.profileStep('normalizeContent'");
		const resolveIdx = source.indexOf("input.profileStep('resolveRelativeUrls'");
		expect(normalizeIdx).toBeGreaterThanOrEqual(0);
		expect(resolveIdx).toBeGreaterThanOrEqual(0);
		expect(normalizeIdx).toBeLessThan(resolveIdx);
	});

	test('behavior: normalizeExtractorOutput strips extractor attributes, skips empty removal in debug', () => {
		const document = parseDocument(
			'<body><div id="x"><p style="margin:0">a</p><div><br></div></div></body>'
		);
		const root = document.getElementById('x')!;
		normalizeExtractorOutput(root, false);
		expect(root.querySelector('p')!.getAttribute('style')).toBeNull();
		expect(root.querySelector('div > div')).toBeNull();

		const debugDoc = parseDocument(
			'<body><div id="y"><div><br></div></div></body>'
		);
		const debugRoot = debugDoc.getElementById('y')!;
		normalizeExtractorOutput(debugRoot, true);
		// Debug mode keeps empty spacers inspectable.
		expect(debugRoot.querySelector('div > div')).not.toBeNull();
	});
});
