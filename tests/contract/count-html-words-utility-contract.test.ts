import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { StageHost } from '../../src/stages/canonical-input';
import { countHtmlWords } from '../../src/utils';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const utilsPath = `${repoRoot}/src/utils.ts`;
const portsPath = `${repoRoot}/src/stages/ports.ts`;
const hostsPath = `${repoRoot}/src/application/runtime-hosts.ts`;
const extractPath = `${repoRoot}/src/application/extract.ts`;

/**
 * RFC-6201 countHtmlWords forwarding migration contract.
 *
 * `countHtmlWords` is a shared DOM-free utility in src/utils.ts. The
 * `StageHost.countHtmlWords` capability and the historical runtime-shell
 * forwarding method are deleted: the runtime host layer, extract attempt policy, and
 * stage ports all call the utility directly. These tests lock the
 * fail-closed contract: utility counting behavior, zero host forwarding,
 * and an unchanged StageHost capability surface (no other capability was
 * removed or added).
 */

// Compile-time lock (fail-closed): the countHtmlWords capability key no
// longer exists on StageHost. If the key reappears, this annotation stops
// compiling because `true` is not assignable to `never`.
type CountHtmlWordsAbsent = 'countHtmlWords' extends keyof StageHost ? never : true;
const _countHtmlWordsAbsent: CountHtmlWordsAbsent = true;
void _countHtmlWordsAbsent;

// Compile-time lock (fail-closed): the normalizeContent capability key no
// longer exists on StageHost either — ports call the normalize-stage
// pipeline function directly. If the key reappears, this annotation stops
// compiling because `true` is not assignable to `never`.
type NormalizeContentAbsent = 'normalizeContent' extends keyof StageHost ? never : true;
const _normalizeContentAbsent: NormalizeContentAbsent = true;
void _normalizeContentAbsent;

// Compile-time lock (fail-closed): the _log capability key no longer
// exists on StageHost — logging moved to the explicit PipelineAttemptInput
// log port (RFC-6201 Story C stage host teardown). If the key reappears,
// this annotation stops compiling.
type LogAbsent = '_log' extends keyof StageHost ? never : true;
const _logAbsent: LogAbsent = true;
void _logAbsent;

// Compile-time lock: the StageHost surface is exactly the historical
// capability set minus countHtmlWords, normalizeContent, and _log. Any
// missing, renamed, or added member breaks this annotation.
type StageHostKeySet = keyof StageHost;
type ExpectedStageHostKeys =
	| 'debug'
	| 'doc'
	| 'sourceDoc'
	| 'context'
	| 'options';
type StageHostSurfaceUnchanged = [StageHostKeySet] extends [ExpectedStageHostKeys]
	? [ExpectedStageHostKeys] extends [StageHostKeySet]
		? true
		: never
	: never;
const _stageHostSurfaceUnchanged: StageHostSurfaceUnchanged = true;
void _stageHostSurfaceUnchanged;

function scanProductionSources(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = `${dir}/${entry.name}`;
		if (entry.isDirectory()) out.push(...scanProductionSources(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) out.push(full);
	}
	return out;
}

describe('countHtmlWords utility — representative counting behavior', () => {
	test('empty input and tags-only input count zero', () => {
		expect(countHtmlWords('')).toBe(0);
		expect(countHtmlWords('   \n\t  ')).toBe(0);
		expect(countHtmlWords('<b></b> <i></i><span></span>')).toBe(0);
	});

	test('plain text and HTML text are counted by whitespace words', () => {
		expect(countHtmlWords('hello world')).toBe(2);
		expect(countHtmlWords('hello   world')).toBe(2);
		expect(countHtmlWords('<p>Hello world</p>')).toBe(2);
		expect(countHtmlWords('<div><span>a</span> b</div>')).toBe(2);
		expect(countHtmlWords("don't stop")).toBe(2);
	});

	test('tags and HTML comments are stripped before counting', () => {
		expect(countHtmlWords('<p>a<!-- b c -->d</p>')).toBe(2);
		expect(countHtmlWords('<ul><li>one</li><li>two</li></ul>')).toBe(2);
	});

	test('named entities decode or fall back to whitespace', () => {
		// Known entities decode to visible text and are counted.
		expect(countHtmlWords('<p>A &amp; B &lt;C&gt; &quot;D&quot;</p>')).toBe(5);
		// nbsp separates words; unknown entities become whitespace.
		expect(countHtmlWords('<p>a&nbsp;b</p>')).toBe(2);
		expect(countHtmlWords('<p>X &trade; Y</p>')).toBe(2);
		// Numeric character references: decimal refs are dropped as whitespace,
		// hex refs are not decoded and stay attached to adjacent text.
		expect(countHtmlWords('<p>A &#65; B</p>')).toBe(2);
		expect(countHtmlWords('<p>a&#65;b</p>')).toBe(2);
		expect(countHtmlWords('<p>a&#x41;b</p>')).toBe(1);
	});

	test('whitespace is collapsed by the word counter', () => {
		expect(countHtmlWords('a\n\n  b\tc')).toBe(3);
	});

	test('CJK characters are counted individually, mixed with Latin words', () => {
		expect(countHtmlWords('中文测试')).toBe(4);
		expect(countHtmlWords('<p>你好 world 测试</p>')).toBe(5);
		expect(countHtmlWords('abc中def')).toBe(3);
	});

	test('utility is stable across repeated calls (pure function)', () => {
		const sample = '<p>hello 世界 &amp; more</p>';
		const first = countHtmlWords(sample);
		expect(countHtmlWords(sample)).toBe(first);
	});
});

describe('countHtmlWords — StageHost forwarding removed (fail-closed)', () => {
	test('utility remains exported from src/utils and is a function', () => {
		expect(typeof countHtmlWords).toBe('function');
		const utilsSource = readFileSync(utilsPath, 'utf8');
		expect(utilsSource).toContain('export function countHtmlWords(content: string): number');
	});

	test('the runtime host layer no longer owns or forwards the countHtmlWords capability', () => {
		const source = readFileSync(hostsPath, 'utf8');
		expect(source).not.toMatch(/this\.countHtmlWords\b/);
		expect(source).not.toMatch(/countHtmlWords\(content: string\): number/);
		// Canonical error recovery owns the direct utility call; the host layer
		// only adapts the runtime and delegates the fallback branch.
		expect(source).not.toMatch(/import\s*{[^}]*\bcountHtmlWords\b[^}]*}\s*from\s*'\.\.\/utils'/);
		const recoverySource = readFileSync(
			fileURLToPath(new URL('../../src/application/canonical-error-recovery.ts', import.meta.url)),
			'utf8',
		);
		expect(recoverySource).toMatch(/import\s*{[^}]*\bcountHtmlWords\b[^}]*}\s*from\s*'\.\.\/utils'/);
		expect(recoverySource).toMatch(/countWords\(errorContent\)/);
	});

	test('extract attempt policy calls the utility, not the session capability', () => {
		// RFC-6201 Story B/D: the retry-policy sequencing (schema word count
		// included) moved from the use case to the canonical attempt policy
		// executor helper.
		const source = readFileSync(
			`${repoRoot}/src/application/canonical-attempt-policy.ts`,
			'utf8'
		);
		expect(source).not.toMatch(/session\.countHtmlWords\b/);
		expect(source).toMatch(/import\s*{\s*countHtmlWords\s*}\s*from\s*'\.\.\/utils'/);
		expect(source).toContain('countHtmlWords(schemaText)');
	});

	test('stage ports call the utility, not a host capability', () => {
		expect(existsSync(portsPath)).toBe(false);
		const contractsSource = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		expect(contractsSource).not.toMatch(/host\.countHtmlWords\b/);
		// RFC-6201 Story C: the canonical payload assembly (including the
		// countHtmlWords call) moved to the export-stage module.
		const stageSource = readFileSync(`${repoRoot}/src/stages/export/stage.ts`, 'utf8');
		expect(stageSource).toMatch(/import\s*\{\s*countHtmlWords\s*\}\s*from\s*'\.\.\/\.\.\/utils'/);
		expect(stageSource).toContain('wordCount: countHtmlWords(content)');
	});

	test('StageHost interface no longer declares countHtmlWords', () => {
		const source = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		const interfaceSource =
			source.match(/export interface StageHost \{[\s\S]*?\n\}/)?.[0] ?? '';
		expect(interfaceSource.length).toBeGreaterThan(0);
		expect(interfaceSource).not.toContain('countHtmlWords');
	});

	test('no production source references any countHtmlWords host/session forwarding', () => {
		const files = scanProductionSources(`${repoRoot}/src`);
		expect(files.length).toBeGreaterThan(0);
		const offenders: string[] = [];
		for (const file of files) {
			const text = readFileSync(file, 'utf8');
			if (
				/this\.countHtmlWords\b/.test(text) ||
				/host\.countHtmlWords\b/.test(text) ||
				/session\.countHtmlWords\b/.test(text)
			) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('StageHost keeps every other capability (no collateral removal)', () => {
		// The compile-time surface lock above asserts the exact key set;
		// this runtime check additionally locks each remaining capability
		// by name in the interface source.
		const source = readFileSync(`${repoRoot}/src/stages/canonical-input.ts`, 'utf8');
		const interfaceSource =
			source.match(/export interface StageHost \{[\s\S]*?\n\}/)?.[0] ?? '';
		const expectedMembers = [
			'debug',
			'doc',
			'sourceDoc',
			'context',
			'options',
		];
		for (const member of expectedMembers) {
			expect(interfaceSource, `StageHost member ${member}`).toContain(member);
		}
		// RFC-6201 Story C: logging moved to the explicit attempt-input port.
		expect(interfaceSource).not.toContain('_log');
		// Fail-closed: the log port exists on PipelineAttemptInput.
		const attemptInputSource =
			source.match(/export interface PipelineAttemptInput \{[\s\S]*?\n\}/)?.[0] ?? '';
		expect(attemptInputSource).toContain('readonly log: (...args: unknown[]) => void;');
	});
});
