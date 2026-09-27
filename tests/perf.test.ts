import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { basename } from 'path';
import { getFixtures, parseDocument } from './helpers';
import { createApplicationExtraction } from '../src/application/extract';
import { buildValidatedContentProfile } from '../src/stages/normalize/build-content';
import { countWords } from '../src/utils';

describe('Performance', () => {
	const fixtures = getFixtures();

	// This benchmark parses every fixture in one test; JSDOM on CI needs more
	// time than the default timeout intended for an individual test.
	test('parse time per fixture (total including DOM parsing)', async () => {
		const results: { name: string; parseTime: number; domTime: number; totalTime: number; size: number; contentLength: number; wordCount: number; diagnostics: number; heapDeltaMB: number }[] = [];
		// Measure local parsing only, without live API requests from async extractors.
		const offlineFetch: typeof fetch = async () => {
			throw new Error('network disabled in performance tests');
		};

		for (const { name, path } of fixtures) {
			const html = readFileSync(path, 'utf-8');
			const urlName = basename(path, '.html').replace(/^[a-z]+--/, '');
			const url = `https://${urlName.replace(/:/g, '/')}`;

			const totalStart = performance.now();

			// Measure DOM parsing separately
			const domStart = performance.now();
			const doc = parseDocument(html, url);
			const domTime = performance.now() - domStart;

			// Measure canonical extraction and Profile validation
			const defuddleStart = performance.now();
			const heapBefore = typeof process !== 'undefined' ? process.memoryUsage().heapUsed : 0;
			const extraction = createApplicationExtraction({
				document: doc,
				url,
				options: { url, disableAsyncSources: true, fetch: offlineFetch },
			});
			const canonical = await extraction.extractCanonicalAsync();
			if (canonical.status === 'failure') throw new Error(`canonical extraction failed: ${canonical.message}`);
			const built = buildValidatedContentProfile(doc, canonical.contentHtml, canonical.metadata);
			if (built.status === 'failure') throw new Error('canonical Profile validation failed');
			const defuddleTime = performance.now() - defuddleStart;
			const heapAfter = typeof process !== 'undefined' ? process.memoryUsage().heapUsed : heapBefore;

			const totalTime = performance.now() - totalStart;

			results.push({
				name,
				parseTime: Math.round(defuddleTime),
				domTime: Math.round(domTime),
				totalTime: Math.round(totalTime),
				size: html.length,
				contentLength: canonical.contentHtml.length,
				wordCount: countWords(canonical.contentHtml.replace(/<[^>]*>/g, ' ')),
				diagnostics: canonical.diagnostics?.length ?? 0,
				heapDeltaMB: Math.round(((heapAfter - heapBefore) / 1024 / 1024) * 100) / 100,
			});
		}

		// Sort by totalTime descending
		results.sort((a, b) => b.totalTime - a.totalTime);

		console.log('\n=== Performance Breakdown (ms) ===');
		console.log('  Total    DOM  Parse  Content  Words  Diag  HeapMB  Size    Fixture');
		console.log('  -----  -----  -----  -------  -----  ----  ------  -----   -------');
		for (const r of results) {
			const sizeKB = (r.size / 1024).toFixed(0);
			console.log(
				`  ${r.totalTime.toString().padStart(5)}  ${r.domTime.toString().padStart(5)}  ${r.parseTime.toString().padStart(5)}  ${r.contentLength.toString().padStart(7)}  ${r.wordCount.toString().padStart(5)}  ${r.diagnostics.toString().padStart(4)}  ${r.heapDeltaMB.toFixed(2).padStart(6)}  ${sizeKB.padStart(5)}KB  ${r.name}`
			);
		}
		for (const result of results) {
			expect(result.contentLength).toBeGreaterThan(0);
			expect(result.wordCount).toBeGreaterThanOrEqual(0);
			expect(result.diagnostics).toBeGreaterThanOrEqual(0);
			expect(result.heapDeltaMB).toBeTypeOf('number');
		}

		const totalParse = results.reduce((sum, r) => sum + r.parseTime, 0);
		const totalDom = results.reduce((sum, r) => sum + r.domTime, 0);
		const totalAll = results.reduce((sum, r) => sum + r.totalTime, 0);
		console.log(`\n  Total:  ${totalAll}ms (DOM: ${totalDom}ms, Parse: ${totalParse}ms)  Count: ${results.length}`);
		console.log(`  DOM is ${((totalDom / totalAll) * 100).toFixed(0)}% of total time`);

		const totalContent = results.reduce((sum, result) => sum + result.contentLength, 0);
		const totalWords = results.reduce((sum, result) => sum + result.wordCount, 0);
		const totalDiagnostics = results.reduce((sum, result) => sum + result.diagnostics, 0);
		console.log(`\n  Canonical totals: ${totalContent} content bytes, ${totalWords} words, ${totalDiagnostics} diagnostics`);
	}, 120_000);
});
