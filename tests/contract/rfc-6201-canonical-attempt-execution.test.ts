import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (relativePath: string): string =>
	readFileSync(`${repoRoot}/${relativePath}`, 'utf8');

describe('RFC-6201 Story B — canonical attempt execution boundary', () => {
	test('fail-closed: execution helper is application-owned and dependency-isolated', () => {
		const source = read('src/application/canonical-attempt-execution.ts');
		expect(source).toContain('export interface CanonicalAttemptExecutionHost');
		expect(source).toContain('export function executeCanonicalAttempt');
		expect(source).not.toContain('ExtractionSession');
		expect(source).not.toContain('DefuddleResponse');
		expect(source).not.toMatch(/from ['"]\.\.\/stages\/ports['"]/);
		expect(source).not.toMatch(/from ['"]\.\/extraction-session['"]/);
		expect(source).not.toMatch(/from ['"]\.\.\/public\//);
		expect(source).not.toContain('runAttemptCanonical(');
	});

	test('fail-closed: host surface contains only explicit state and cache ports', () => {
		const source = read('src/application/canonical-attempt-execution.ts');
		const interfaceStart = source.indexOf('export interface CanonicalAttemptExecutionHost');
		const interfaceEnd = source.indexOf('\n}', interfaceStart);
		expect(interfaceStart).toBeGreaterThan(-1);
		expect(interfaceEnd).toBeGreaterThan(interfaceStart);
		const host = source.slice(interfaceStart, interfaceEnd);
		for (const member of [
			'getWorkingDocument',
			'getSourceDocument',
			'getContext',
			'getBaseOptions',
			'isDebug',
			'getEntryCloneMs',
			'log',
			'getCachedSchemaOrgData',
			'cacheSchemaOrgData',
			'getCachedMetaTags',
			'cacheMetaTags',
			'getCachedMetadata',
			'cacheMetadata',
			'getCachedMobileStyles',
			'cacheMobileStyles',
			'getCachedSmallImages',
			'cacheSmallImages'
		]) {
			expect(host).toContain(member);
		}
		expect(host).not.toContain('runAttempt');
		expect(host).not.toContain('DefuddleResponse');
	});

	test('fail-closed: session keeps only the empty-document guard and helper delegation', () => {
		const source = read('src/application/extraction-session.ts');
		const methodStart = source.indexOf('\n\trunAttemptCanonical(');
		const methodEnd = source.indexOf('\n\t/**\n\t * Narrow host surface', methodStart);
		expect(methodStart).toBeGreaterThan(-1);
		expect(methodEnd).toBeGreaterThan(methodStart);
		const method = source.slice(methodStart, methodEnd);
		expect(method).toContain('buildEmptyDocumentCanonicalExport');
		expect(method).toContain('executeCanonicalAttempt(this.attemptExecutionHost(), overrideOptions, startTime)');
		for (const legacyStep of [
			'createRemovalDiagnosticsSink',
			'routeSyncSourceExtraction',
			'resolveCanonicalAttemptPrecontext',
			'resolveCanonicalLiveMeasurements',
			'assembleCanonicalAttemptClone',
			'assembleCanonicalAttemptInput',
			'executeCanonicalStages',
			'recoverCanonicalAttemptError'
		]) {
			expect(method).not.toContain(legacyStep);
		}
	});

	test('fail-closed: helper owns the complete attempt sequence exactly once', () => {
		const source = read('src/application/canonical-attempt-execution.ts');
		for (const step of [
			'resolveCanonicalAttemptPrecontext',
			'routeSyncSourceExtraction',
			'resolveCanonicalLiveMeasurements',
			'assembleCanonicalAttemptClone',
			'assembleCanonicalAttemptInput',
			'executeCanonicalStages',
			'recoverCanonicalAttemptError'
		]) {
			expect(source.match(new RegExp(`\\b${step}\\b`, 'g'))?.length).toBeGreaterThan(0);
		}
		expect(source.match(/executeCanonicalStages\(/g)?.length).toBe(1);
		expect(source.match(/recoverCanonicalAttemptError\(/g)?.length).toBe(1);
	});
});
