/**
 * RFC-6201 Story B/D: canonical async extraction orchestration contract.
 *
 * The async-first / wordCount-0 fallback sequencing must be owned by the
 * pure application helper (src/application/canonical-async-extraction.ts)
 * over an explicit minimal host port whose gates come from the frozen,
 * DOM-free SourceFallbackPolicy (src/sources/fallback-policy.ts):
 * preferred-async first when async sources are enabled, then the
 * synchronous canonical attempt chain, then the zero-word generic async
 * fallback (gated on the same async enablement).
 * Abort and non-abort errors from the synchronous chain propagate unchanged
 * (the use-case boundary owns the failure mapping), and the source ordering
 * is asserted with a deterministic injected host; the policy is read once
 * per request and both gates are evaluated through the policy evaluators.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	runCanonicalAsyncExtraction,
	type CanonicalAsyncExtractionHost
} from '../../src/application/canonical-async-extraction';
import { resolveSourceFallbackPolicy } from '../../src/sources/fallback-policy';
import { OrchestratorAbortError } from '../../src/core/pipeline/orchestrator';

const helperPath = fileURLToPath(
	new URL('../../src/application/canonical-async-extraction.ts', import.meta.url),
);
const useCaseSource = readFileSync(
	fileURLToPath(new URL('../../src/application/extract.ts', import.meta.url)),
	'utf8',
);

type ScriptedStage = {
	contentHtml: string;
	observability: { wordCount: number; parseMs: number };
	metadata: { title: ''; description: ''; author: ''; published: ''; site: '' };
	marker: string;
};

function stageOf(wordCount: number, marker: string): ScriptedStage {
	return {
		contentHtml: `<p>${marker}</p>`,
		observability: { wordCount, parseMs: 0 },
		metadata: { title: '', description: '', author: '', published: '', site: '' },
		marker
	};
}

/** Recording host: captures the effect order and answers from a script. */
function createScriptedHost(config: {
	prefersAsync: boolean;
	preferred?: ScriptedStage | null;
	sync?: ScriptedStage;
	syncError?: Error;
	fallback?: ScriptedStage | null;
}): CanonicalAsyncExtractionHost & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		getSourceFallbackPolicy: () => {
			calls.push(`policy:${config.prefersAsync ? 'enabled' : 'disabled'}`);
			return resolveSourceFallbackPolicy({ disableAsyncSources: !config.prefersAsync });
		},
		tryPreferredAsyncExtraction: async () => {
			calls.push('preferred');
			return config.preferred ?? null;
		},
		runSyncCanonicalExtraction: () => {
			calls.push('sync');
			if (config.syncError) throw config.syncError;
			return config.sync ?? stageOf(10, 'sync');
		},
		tryAsyncFallbackExtraction: async () => {
			calls.push('fallback');
			return config.fallback ?? null;
		}
	};
}

describe('RFC-6201 canonical async extraction orchestration', () => {
	test('async-first: preferred extractor result wins without touching the sync chain', async () => {
		const host = createScriptedHost({ prefersAsync: true, preferred: stageOf(42, 'preferred') });
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>preferred</p>');
		expect(host.calls).toEqual(['policy:enabled', 'preferred']);
	});

	test('async disabled: neither async runner runs, sync result returned directly', async () => {
		const host = createScriptedHost({ prefersAsync: false, sync: stageOf(7, 'sync') });
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>sync</p>');
		expect(host.calls).toEqual(['policy:disabled', 'sync']);
	});

	test('zero-word sync attempt with async enabled falls back to the generic async runner', async () => {
		const host = createScriptedHost({
			prefersAsync: true,
			preferred: null,
			sync: stageOf(0, 'sync-empty'),
			fallback: stageOf(33, 'fallback')
		});
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>fallback</p>');
		expect(host.calls).toEqual(['policy:enabled', 'preferred', 'sync', 'fallback']);
	});

	test('zero-word sync attempt with a null fallback keeps the sync result', async () => {
		const host = createScriptedHost({
			prefersAsync: true,
			preferred: null,
			sync: stageOf(0, 'sync-empty'),
			fallback: null
		});
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>sync-empty</p>');
		expect(host.calls).toEqual(['policy:enabled', 'preferred', 'sync', 'fallback']);
	});

	test('non-zero-word sync attempt never runs the fallback runner', async () => {
		const host = createScriptedHost({ prefersAsync: true, preferred: null, sync: stageOf(5, 'sync') });
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>sync</p>');
		expect(host.calls).toEqual(['policy:enabled', 'preferred', 'sync']);
	});

	test('zero-word sync attempt with async disabled never runs the fallback runner', async () => {
		const host = createScriptedHost({ prefersAsync: false, sync: stageOf(0, 'sync-empty') });
		const result = await runCanonicalAsyncExtraction(host);
		expect(result.contentHtml).toBe('<p>sync-empty</p>');
		expect(host.calls).toEqual(['policy:disabled', 'sync']);
	});

	test('abort errors from the sync chain propagate unchanged to the use-case boundary', async () => {
		const abort = new OrchestratorAbortError('extraction aborted before initial attempt');
		const host = createScriptedHost({ prefersAsync: true, preferred: null, syncError: abort });
		await expect(runCanonicalAsyncExtraction(host)).rejects.toBe(abort);
		expect(host.calls).toEqual(['policy:enabled', 'preferred', 'sync']);
	});

	test('non-abort sync errors also propagate (no swallowing at this layer)', async () => {
		const boom = new Error('boom');
		const host = createScriptedHost({ prefersAsync: false, syncError: boom });
		await expect(runCanonicalAsyncExtraction(host)).rejects.toBe(boom);
	});
});

describe('RFC-6201 canonical async extraction ownership (fail-closed source)', () => {
	test('the helper module exists and the use case no longer owns the inline sequencing', () => {
		const helperSource = readFileSync(helperPath, 'utf8');
		expect(helperSource).toContain('runCanonicalAsyncExtraction');
		// The use case delegates to the helper and resolves the policy instead
		// of inlining the legacy gates.
		expect(useCaseSource).toContain('runCanonicalAsyncExtraction');
		expect(useCaseSource).toContain('resolveSourceFallbackPolicy');
		expect(useCaseSource).not.toContain('wordCount === 0 && session.options.useAsync');
		expect(useCaseSource).not.toContain('session.options.useAsync !== false');
	});

	test('the helper has no session/orchestrator/legacy-response dependency', () => {
		const helperSource = readFileSync(helperPath, 'utf8');
		expect(helperSource).not.toMatch(/ExtractionSession|runOrchestrator|DefuddleResponse/);
	});
});
