/**
 * RFC-6201 Story B: per-attempt clone / pipeline-input assembly isolation.
 *
 * The assembly that used to live inline in `runAttemptCanonical` is now the
 * pure application helper `src/application/canonical-attempt-assembly.ts`.
 * These tests pin its behavior (clone ownership, profile keys and folding,
 * mobile-style application order, closed input field set, cover-image commit
 * timing) and fail closed on contract drift (no session/orchestrator/public
 * facade dependency, no compatibility aliases).
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDocument } from '../helpers';
import {
	assembleCanonicalAttemptClone,
	assembleCanonicalAttemptInput
} from '../../src/application/canonical-attempt-assembly';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import type { ExtractionMetadataSnapshot } from '../../src/application/canonical-stage-metadata';

function makeMetadata(image = 'https://example.test/cover.png'): ExtractionMetadataSnapshot {
	return {
		title: 'Title',
		description: 'Description',
		author: 'Author',
		published: '2026-01-01',
		site: 'Example',
		language: 'en',
		image
	};
}

function makeCloneHost(doc: Document, options: { profile: boolean; entryCloneMs: number }) {
	const profile: Record<string, number> = {};
	const profileStep = <T>(name: string, fn: () => T): T => {
		if (!options.profile) return fn();
		const t = performance.now();
		const result = fn();
		profile[name] = Math.round(performance.now() - t);
		return result;
	};
	return {
		host: {
			getWorkingDocument: () => doc,
			getEntryCloneMs: () => options.entryCloneMs,
			getMobileStyles: () => [],
			profileStep,
			getProfile: () => profile,
			isProfiling: () => options.profile
		},
		profile
	};
}

describe('RFC-6201 canonical attempt assembly (clone)', () => {
	test('produces an independent working clone and merges adjacent text nodes', () => {
		const doc = parseDocument('<html><body><p id="p">a&#39;b</p></body></html>');
		// Force adjacent text nodes (what linkedom-style parsers create).
		const p = doc.querySelector('p')!;
		p.appendChild(doc.createTextNode('c'));
		const { host } = makeCloneHost(doc, { profile: false, entryCloneMs: 0 });
		const clone = assembleCanonicalAttemptClone(host);
		expect(clone).not.toBe(doc);
		expect(clone.querySelector('p')?.textContent).toBe("a'bc");
		// Clone mutations never reach the working document.
		clone.body.setAttribute('data-marker', 'x');
		expect(doc.body.getAttribute('data-marker')).toBeNull();
	});

	test('profiles under the historical step keys and folds the entry clone duration', () => {
		const doc = parseDocument('<html><body><p>x</p></body></html>');
		const { host, profile } = makeCloneHost(doc, { profile: true, entryCloneMs: 41 });
		assembleCanonicalAttemptClone(host);
		// Same two profileStep keys as the historical inline body, in order.
		expect(Object.keys(profile)).toEqual(['cloneDocument', 'applyMobileStyles']);
		// The entry ownership clone duration is folded into `cloneDocument`.
		expect(profile.cloneDocument).toBeGreaterThanOrEqual(41);
	});

	test('records no profile keys when profiling is disabled', () => {
		const doc = parseDocument('<html><body><p>x</p></body></html>');
		const { host, profile } = makeCloneHost(doc, { profile: false, entryCloneMs: 41 });
		assembleCanonicalAttemptClone(host);
		expect(profile).toEqual({});
	});
});

describe('RFC-6201 canonical attempt assembly (input)', () => {
	test('assembles the closed PipelineAttemptInput field set, forwarding host state verbatim', () => {
		const clone = parseDocument('<html><body><p>x</p></body></html>');
		const metadata = makeMetadata();
		const schemaOrgData = { '@type': 'Article' } as const;
		const smallImages = new Set(['https://example.test/tiny.png']);
		const removalSink = createRemovalDiagnosticsSink(false);
		const mediaResourceBridge = { inputs: [] };
		const profile: Record<string, number> = {};
		const profileStep = <T>(_name: string, fn: () => T): T => fn();
		const logs: unknown[][] = [];
		const { input, commitCoverImageUpgrade } = assembleCanonicalAttemptInput(
			{
				profileStep,
				getProfile: () => profile,
				isProfiling: () => true,
				getStartTime: () => 1234,
				log: (...args: unknown[]) => logs.push(args),
				getMetadata: () => metadata,
				getSchemaOrgData: () => schemaOrgData
			},
			{
				clone,
				options: {} as never,
				smallImages,
				removalSink,
				extractorStage: undefined,
				mediaResourceBridge
			}
		);
		// Closed field set — no compatibility extras.
		expect(Object.keys(input).sort()).toEqual([
			'clone',
			'coverImage',
			'doProfile',
			'extractorStage',
			'log',
			'mediaResourceBridge',
			'metadata',
			'options',
			'profile',
			'profileStep',
			'removalSink',
			'schemaOrgData',
			'smallImages',
			'startTime'
		]);
		expect(input.clone).toBe(clone);
		expect(input.schemaOrgData).toBe(schemaOrgData);
		expect(input.smallImages).toBe(smallImages);
		expect(input.removalSink).toBe(removalSink);
		expect(input.mediaResourceBridge).toBe(mediaResourceBridge);
		expect(input.profile).toBe(profile);
		expect(input.doProfile).toBe(true);
		expect(input.startTime).toBe(1234);
		input.log('a');
		expect(logs).toEqual([['a']]);
		// Canonical metadata is a plain projection of the snapshot (fail-closed
		// closed set: no legacy fields leak through).
		expect({ ...input.metadata }).toEqual({
			title: 'Title',
			description: 'Description',
			author: 'Author',
			published: '2026-01-01',
			site: 'Example',
			language: 'en',
			image: 'https://example.test/cover.png'
		});
		// Cover-image upgrade stays uncommitted until the owner commits it.
		input.coverImage.current = 'https://example.test/upgraded.png';
		expect(metadata.image).toBe('https://example.test/cover.png');
		commitCoverImageUpgrade();
		expect(metadata.image).toBe('https://example.test/upgraded.png');
	});

	test('fail-closed: helper stays session/orchestrator-free and the session delegates the assembly', () => {
		const helperSource = readFileSync(
			new URL('../../src/application/canonical-attempt-assembly.ts', import.meta.url),
			'utf8'
		);
		expect(helperSource).not.toMatch(/extraction-session/);
		expect(helperSource).not.toMatch(/runOrchestrator/);
		expect(helperSource).not.toMatch(/createStagePorts/);
		expect(helperSource).not.toContain('export class');
		expect(helperSource).not.toMatch(/DefuddleResponse/);

		const sessionSource = readFileSync(
			new URL('../../src/application/extraction-session.ts', import.meta.url),
			'utf8'
		);
		const attemptSource = readFileSync(
			new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url),
			'utf8'
		);
		// The per-attempt clone is owned by the canonical attempt helper, not the
		// session's thin delegation wrapper.
		expect(sessionSource).not.toContain('cloneNode(true)');
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		expect(attemptSource).toContain('assembleCanonicalAttemptClone');
		expect(attemptSource).toContain('assembleCanonicalAttemptInput');
	});
});
