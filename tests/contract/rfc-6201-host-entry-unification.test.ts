import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(__dirname, '../..');

describe('RFC-6201 Story B - host entry unification', () => {
	test('CLI consumes the canonical api entry modules', () => {
		const source = readFileSync(join(root, 'src/cli.ts'), 'utf8');
		expect(source).toContain("from './api/node'");
		expect(source).toContain("from './api/export'");
		expect(source).not.toMatch(/from ['"].*\/(?:public|hard-fork)\/(?:node|export-document|contracts|errors)['"]/);
	});

	test('website conversion and playground consume the hard-fork exporter/read modules', () => {
		const convert = readFileSync(join(root, 'website/src/convert.ts'), 'utf8');
		const playground = readFileSync(join(root, 'website/src/client/playground.ts'), 'utf8');
		expect(convert).toContain("../../src/api/node");
		expect(convert).toContain("../../src/api/export");
		expect(playground).toContain("../../../src/api/export");
		expect(`${convert}\n${playground}`).not.toMatch(/src\/(?:public|hard-fork)\/(?:node|export-document|contracts|errors)/);
	});

	test('website host path no longer forwards the retired useAsync option', () => {
		const convert = readFileSync(join(root, 'website/src/convert.ts'), 'utf8');
		const docs = readFileSync(join(root, 'website/src/docs-content.ts'), 'utf8');
		expect(convert).not.toMatch(/useAsync/);
		expect(docs).not.toMatch(/<code>useAsync<\/code>/);
	});
});
