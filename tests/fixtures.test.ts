import { describe, test, expect } from 'vitest';
import { getString, isRecord } from '../src/utils/unknown';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, basename, extname } from 'path';
import { Defuddle } from './helpers/legacy-defuddle';
import type { DefuddleResponse } from '../src/types';
import { getFixtures, parseDocument, normalizeHtmlAttributes, normalizeMarkdownHtml } from './helpers';

/**
 * Fixtures-based testing for Defuddle extractors
 * 
 * This test suite automatically discovers HTML fixtures in the tests/fixtures directory
 * and runs comprehensive tests against them. It saves expected results as markdown files
 * in tests/expected/ with JSON metadata as a preamble for easy comparison and review.
 * 
 * How it works:
 * 1. Processes all .html files in tests/fixtures/ with Defuddle
 * 2. Compares against saved expected results in tests/expected/
 * 3. Fails if no expected result exists
 * 4. If results differ, fails the test
 * 
 * Output format:
 * Each expected result is saved as a single .md file with:
 * - JSON metadata (excluding content) as a code block preamble
 * - Followed by the markdown content
 * 
 * To add new fixtures:
 * 1. Add .html files to tests/fixtures/
 * 2. Run `npm run test:update-fixtures` to create baseline expected results
 * 3. Review the generated files in tests/expected/
 * 
 * To update expected results:
 * 1. Run `npm run test:update-fixtures`
 * 2. Review the updated files in tests/expected/
 */

// Helper function to save/load expected results
function getExpectedMarkdownPath(fixtureName: string): string {
  return join(__dirname, 'expected', `${fixtureName}.md`);
}

function getExpectedHtmlPath(fixtureName: string): string {
  return join(__dirname, 'expected', `${fixtureName}.html`);
}

function saveExpectedResult(fixtureName: string, result: string): void {
  const expectedDir = join(__dirname, 'expected');
  if (!existsSync(expectedDir)) {
    mkdirSync(expectedDir, { recursive: true });
  }

  writeFileSync(getExpectedMarkdownPath(fixtureName), result, 'utf-8');
}

function loadExpectedResult(fixtureName: string): string | null {
  const expectedPath = getExpectedMarkdownPath(fixtureName);
  if (!existsSync(expectedPath)) {
    return null;
  }

  return readFileSync(expectedPath, 'utf-8');
}

function loadExpectedHtml(fixtureName: string): string | null {
  const expectedPath = getExpectedHtmlPath(fixtureName);
  if (!existsSync(expectedPath)) {
    return null;
  }
  return readFileSync(expectedPath, 'utf-8');
}

function createComparableResult(response: DefuddleResponse): string {
  const metadataOnly = {
    title: response.title,
    author: response.author,
    site: response.site,
    published: response.published,
  };
  const jsonPreamble = '```json\n' + JSON.stringify(metadataOnly, null, 2) + '\n```\n\n';
  return jsonPreamble + response.contentMarkdown;
}

describe('Fixtures Tests', () => {
  const fixtures = getFixtures();
  const shouldUpdateFixtures = process.env.UPDATE_FIXTURES === '1';
  
  test('should have fixtures to test', () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  test.each(fixtures)('should process fixture: $name', async ({ name, path }) => {
    // Load the HTML fixture
    const html = readFileSync(path, 'utf-8');
    
    // Extract test URL from JSON frontmatter comment, fall back to filename
    const frontmatterMatch = html.match(/<!--\s*(\{"url":.*?\})\s*-->/);
	    const frontmatterJson = frontmatterMatch?.[1];
	    const parsedFrontmatter: unknown = frontmatterJson ? JSON.parse(frontmatterJson) : {};
	    const frontmatter = isRecord(parsedFrontmatter) ? parsedFrontmatter : {};
	    const urlName = basename(path, '.html').replace(/^[a-z]+--/, '');
	    const url = getString(frontmatter, 'url') || `https://${urlName}`;
    const doc = parseDocument(html, url);
    // Keep fixtures hermetic: extractors for /status/<id> URLs (e.g. X) otherwise
    // hit publish.twitter.com/api.fxtwitter.com over the live network, which is slow
    // and nondeterministic — a placeholder id can collide with a real tweet (see #272,
    // where 1234567890 resolved to a real account). Failing the fetch forces the
    // deterministic DOM-extraction path the fixtures are written to exercise.
	    const offlineFetch: typeof fetch = async () => {
	      throw new Error('network disabled in fixture tests');
	    };
    const response = await Defuddle(doc, url, { separateMarkdown: true, fetch: offlineFetch });
    const result = createComparableResult(response);
    const expected = loadExpectedResult(name);
    
    // Basic validation to ensure the extraction worked
    expect(response.content.length).toBeGreaterThan(0);
    expect(response.contentMarkdown?.length).toBeGreaterThan(0);

    if (shouldUpdateFixtures) {
      saveExpectedResult(name, result);
    } else {
      expect(expected, `Missing expected result for ${name}; run npm run test:update-fixtures`).not.toBeNull();
    }

    if (expected && !shouldUpdateFixtures) {
      expect(normalizeMarkdownHtml(result.trim())).toEqual(normalizeMarkdownHtml(expected.trim()));
    }

    const expectedHtml = loadExpectedHtml(name);
    if (expectedHtml) {
      expect(normalizeHtmlAttributes(response.content.trim())).toEqual(normalizeHtmlAttributes(expectedHtml.trim()));
    }
  });
});
