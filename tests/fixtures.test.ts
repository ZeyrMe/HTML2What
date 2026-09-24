import { describe, test, expect } from 'vitest';
import { getString, isRecord } from '../src/utils/unknown';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, basename } from 'path';
import { createApplicationExtraction } from '../src/application/extract';
import { buildValidatedContentProfile } from '../src/stages/normalize/build-content';
import { exportDocument } from '../src/hard-fork';
import { getFixtures, parseDocument, normalizeHtmlAttributes } from './helpers';

/**
 * Fixtures-based testing for the canonical extraction/Profile/exporter path.
 * 
 * This test suite automatically discovers HTML fixtures in the tests/fixtures directory
 * and runs comprehensive tests against them. Canonical HTML goldens live in a
 * separate directory so the historical Markdown compatibility expected files
 * are never used as the successor engine's acceptance baseline.
 * 
 * How it works:
 * 1. Processes all .html files in tests/fixtures/ through canonical extraction
 * 2. Compares against saved expected results in tests/expected/canonical/
 * 3. Fails if no expected result exists
 * 4. If results differ, fails the test
 * 
 * Output format: one canonical HTML fragment per fixture.
 * 
 * To add new fixtures:
 * 1. Add .html files to tests/fixtures/
 * 2. Run `npm run test:update-canonical-fixtures` to create canonical baseline results
 * 3. Review the generated files in tests/expected/canonical/
 * 
 * To update expected results:
 * 1. Run `npm run test:update-canonical-fixtures`
 * 2. Review the updated files in tests/expected/canonical/
 */

// Helper function to save/load expected results
const canonicalExpectedDirectory = join(__dirname, 'expected', 'canonical');

function getCanonicalExpectedPath(fixtureName: string): string {
  return join(canonicalExpectedDirectory, `${fixtureName}.html`);
}

function saveCanonicalExpected(fixtureName: string, result: string): void {
  const expectedDir = canonicalExpectedDirectory;
  if (!existsSync(expectedDir)) {
    mkdirSync(expectedDir, { recursive: true });
  }

  writeFileSync(getCanonicalExpectedPath(fixtureName), `${result.trim()}\n`, 'utf-8');
}

function loadCanonicalExpected(fixtureName: string): string | null {
  const expectedPath = getCanonicalExpectedPath(fixtureName);
  if (!existsSync(expectedPath)) {
    return null;
  }

  return readFileSync(expectedPath, 'utf-8');
}

async function extractCanonicalHtml(document: Document, url: string): Promise<string> {
  const offlineFetch: typeof fetch = async () => {
    throw new Error('network disabled in fixture tests');
  };
  const extraction = createApplicationExtraction({
    document,
    url,
    options: { url, useAsync: false, fetch: offlineFetch },
  });
  const canonical = await extraction.extractCanonicalAsync();
  if (canonical.status === 'failure') {
    throw new Error(`canonical extraction failed: ${canonical.message}`);
  }
  const profile = buildValidatedContentProfile(document, canonical.contentHtml, canonical.metadata);
  if (profile.status === 'failure') {
    throw new Error('canonical Profile validation failed');
  }
  const exported = exportDocument(profile.profile, { format: 'html' });
  if (exported.status === 'failure') {
    throw new Error(`canonical HTML export failed: ${exported.error.message}`);
  }
  return exported.output;
}

describe('Fixtures Tests', () => {
  const fixtures = getFixtures();
  const shouldUpdateFixtures = process.env.UPDATE_CANONICAL_FIXTURES === '1';
  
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
    const result = await extractCanonicalHtml(doc, url);
    const expected = loadCanonicalExpected(name);
    
    // Basic validation to ensure the extraction worked
    expect(result.length).toBeGreaterThan(0);

    if (shouldUpdateFixtures) {
      saveCanonicalExpected(name, result);
    } else {
      expect(expected, `Missing canonical expected result for ${name}; run npm run test:update-canonical-fixtures`).not.toBeNull();
    }

    if (expected && !shouldUpdateFixtures) {
      expect(normalizeHtmlAttributes(result.trim())).toEqual(normalizeHtmlAttributes(expected.trim()));
    }
  });
});
