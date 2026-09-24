import { describe, expect, test } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML, serializeHTML } from '../src/utils/dom';
import { parseDocument, normalizeHtmlAttributes } from './helpers';
import { exportDocument, read } from '../src/hard-fork';

type ProfileSnapshot =
	| { kind: 'element'; name: string; attributes: Record<string, string>; children: ProfileSnapshot[] }
	| { kind: 'text'; value: string };

const fixturePath = join(__dirname, 'fixtures', 'author-contact-block.html');
const goldenDirectory = join(__dirname, 'expected', 'intermediate-canonical');
const htmlGoldenPath = join(goldenDirectory, 'author-contact-block.html');
const profileGoldenPath = join(goldenDirectory, 'author-contact-block.profile.json');
const shouldUpdate = process.env.UPDATE_INTERMEDIATE_GOLDENS === '1';

function snapshotNode(node: Node): ProfileSnapshot | null {
	if (node.nodeType === 3) {
		const value = node.textContent?.replace(/\s+/g, ' ').trim() || '';
		return value ? { kind: 'text', value } : null;
	}
	if (node.nodeType !== 1) return null;
	const element = node as Element;
	const attributes = Object.fromEntries(
		Array.from(element.attributes)
			.sort((left, right) => left.name.localeCompare(right.name))
			.map(attribute => [attribute.name, attribute.value]),
	);
	const children = Array.from(element.childNodes)
		.map(snapshotNode)
		.filter((child): child is ProfileSnapshot => child !== null);
	return { kind: 'element', name: element.tagName.toLowerCase(), attributes, children };
}

function createProfileSnapshot(html: string, url: string): ProfileSnapshot[] {
	const document = parseDocument('<html><body></body></html>', url);
	const container = document.createElement('div');
	container.appendChild(parseHTML(document, html));
	return Array.from(container.childNodes)
		.map(snapshotNode)
		.filter((node): node is ProfileSnapshot => node !== null);
}

function writeGoldens(html: string, profile: ProfileSnapshot[]): void {
	if (!existsSync(goldenDirectory)) mkdirSync(goldenDirectory, { recursive: true });
	writeFileSync(htmlGoldenPath, `${html.trim()}\n`, 'utf8');
	writeFileSync(profileGoldenPath, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
}

describe('intermediate HTML/Profile golden', () => {
	test('freezes a representative normal-DOM extraction before Profile implementation', async () => {
		const source = readFileSync(fixturePath, 'utf8');
		const url = 'https://university.example/news/quantum';
		const document = parseDocument(source, url);
		const result = await read(document, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const exported = exportDocument(result.profile, { format: 'html' });
		expect(exported.status).not.toBe('failure');
		if (exported.status === 'failure') return;
		const html = normalizeHtmlAttributes(exported.output);
		const profile = createProfileSnapshot(html, url);

		if (shouldUpdate) writeGoldens(html, profile);
		const expectedHtml = existsSync(htmlGoldenPath) ? readFileSync(htmlGoldenPath, 'utf8').trim() : null;
		const expectedProfile = existsSync(profileGoldenPath) ? readFileSync(profileGoldenPath, 'utf8').trim() : null;
		if (!shouldUpdate) {
			expect(expectedHtml, 'Missing HTML golden; run npm run test:update-intermediate-goldens').not.toBeNull();
			expect(expectedProfile, 'Missing Profile golden; run npm run test:update-intermediate-goldens').not.toBeNull();
		}
		if (expectedHtml !== null && !shouldUpdate) expect(html).toBe(expectedHtml);
		if (expectedProfile !== null && !shouldUpdate) expect(JSON.stringify(profile, null, 2)).toBe(expectedProfile);
		expect(exported.output.length).toBeGreaterThan(0);
		const outputDocument = parseDocument('<html><body></body></html>', url);
		const outputContainer = outputDocument.createElement('div');
		outputContainer.appendChild(parseHTML(outputDocument, exported.output));
		expect(serializeHTML(outputContainer)).toContain('<p');
	});
});
